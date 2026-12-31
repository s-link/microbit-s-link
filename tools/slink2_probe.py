#!/usr/bin/env python3
"""S-LiNK 2.0 のホストとして実機に接続し、規格書 附属書 A の手順を実行する (macOS / CoreMIDI)。

  1. すべての MIDI 出力ポートへ異なる transaction_id の HELLO を送り、入出力ポートの組を確定
  2. MODEL_ID / DEVICE_ID / FIRMWARE_VERSION
  3. CAPABILITY を total まで読む
  4. PORT_NAME
  5. 入力チャンネルをすべて READ して物理量で表示

使い方:
  python3 tools/slink2_probe.py                 接続して 1 回読む
  python3 tools/slink2_probe.py --watch 10      10 秒間、読み続ける
  python3 tools/slink2_probe.py --servo 0 90    port 0 のサーボを 90 度にして 3 秒保持し、解放する
  python3 tools/slink2_probe.py --level 1 50    port 1 を 50 % で 3 秒駆動し、解放する
  python3 tools/slink2_probe.py --timeout-test 0  port 0 を駆動したまま送信を止め、2 秒後の解放を確かめる

送受信したバイト列は -v で表示する。
"""
import argparse
import os
import ctypes
import ctypes.util
import sys
import threading
import time

cm = ctypes.CDLL("/System/Library/Frameworks/CoreMIDI.framework/CoreMIDI")
cf = ctypes.CDLL(ctypes.util.find_library("CoreFoundation"))

kCFStringEncodingUTF8 = 0x08000100
cf.CFStringCreateWithCString.restype = ctypes.c_void_p
cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
for f in ("MIDIGetNumberOfSources", "MIDIGetNumberOfDestinations"):
    getattr(cm, f).restype = ctypes.c_ulong
for f in ("MIDIGetSource", "MIDIGetDestination"):
    getattr(cm, f).restype = ctypes.c_uint32
    getattr(cm, f).argtypes = [ctypes.c_ulong]
cm.MIDIPacketListInit.restype = ctypes.c_void_p
cm.MIDIPacketListInit.argtypes = [ctypes.c_void_p]
cm.MIDIPacketListAdd.restype = ctypes.c_void_p
cm.MIDIPacketListAdd.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_void_p,
                                 ctypes.c_uint64, ctypes.c_ulong, ctypes.c_char_p]
cm.MIDIPortConnectSource.argtypes = [ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p]

MANUFACTURER = [0x00, 0x40, 0x08]
PROTOCOL = 0x02
HELLO, MODEL_ID, DEVICE_ID, FIRMWARE_VERSION, CAPABILITY = range(5)
CHANNEL_STATUS, CHANNEL_ELECTRICAL, PORT_NAME, KEEPALIVE = 0x05, 0x06, 0x07, 0x08
ACK, ERROR, PENDING, READ, WRITE, PORT_RELEASE = 0x09, 0x0A, 0x0B, 0x10, 0x20, 0x21
ERROR_NAMES = {1: "BAD_REQUEST", 2: "UNSUPPORTED_FUNCTION_ID", 3: "BAD_PORT", 4: "NOT_PRESENT",
               5: "MEASURE_FAILED", 6: "ROLE_CONFLICT", 7: "BUSY", 8: "DEVICE_RESET",
               9: "UNSUPPORTED_COMMAND", 10: "CANCELLED"}

# 機能表のうち、この道具が値を解釈できるもの: 名前、単位、payload の欄(型の並び)
FUNCTIONS = {
    0x0100: ("DIGITAL_IN", "", ["U7"]),
    0x0101: ("DIGITAL_IN_PU", "", ["U7"]),
    0x0102: ("ANALOG_IN", "", ["U28"]),
    0x0300: ("ILLUM", "lx", ["U28"]),
    0x0304: ("TEMP", "degC", ["S28"]),
    0x0403: ("ACCEL", "m/s2", ["S28", "S28", "S28"]),
    0x0500: ("BUTTON", "", ["U7"]),
    0x1000: ("LEVEL", "%", ["U14"]),
    0x1001: ("SERVO", "deg", ["U14"]),
}
TYPE_BYTES = {"U7": 1, "U14": 2, "U28": 4, "S28": 4}

verbose = False


def cfstr(s):
    return ctypes.c_void_p(cf.CFStringCreateWithCString(None, s.encode(), kCFStringEncodingUTF8))


def endpoint_name(obj):
    out = ctypes.c_void_p()
    if cm.MIDIObjectGetStringProperty(ctypes.c_uint32(obj), cfstr("name"), ctypes.byref(out)) or not out:
        return "?"
    buf = ctypes.create_string_buffer(512)
    cf.CFStringGetCString(out, buf, 512, kCFStringEncodingUTF8)
    return buf.value.decode()


def hexs(data):
    return " ".join("%02X" % b for b in data)


def u14(v):
    return [v & 0x7F, (v >> 7) & 0x7F]


def decode(kind, data):
    v = 0
    for i, b in enumerate(data):
        v |= b << (7 * i)
    if kind == "S28" and v >= 0x8000000:
        v -= 0x10000000
    return v


# --- 受信: 入力ポートごとに SysEx を再構成する（USB 転送や API の受信単位を境界とみなさない）---
lock = threading.Lock()
partial = {}      # 入力ポート番号 -> 組み立て中の SysEx(None = SysEx の外)
messages = {}     # 入力ポート番号 -> 受信済みメッセージ(F0 と F7 を除いたバイト列)のリスト

MIDIReadProc = ctypes.CFUNCTYPE(None, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p)


def feed(source, data):
    for b in data:
        if b >= 0xF8:                   # System Real Time は切り分ける
            continue
        if b == 0xF0:
            partial[source] = []
        elif b == 0xF7:
            if partial.get(source) is not None:
                messages.setdefault(source, []).append(partial[source])
            partial[source] = None
        elif b & 0x80:                  # ほかのステータスが来たら途中の SysEx は破棄
            partial[source] = None
        elif partial.get(source) is not None:
            partial[source].append(b)


def read_proc(pktlist, refcon, src_refcon):
    # MIDIPacketList: UInt32 numPackets の直後(offset 4)から MIDIPacket が並ぶ。
    # MIDIPacket: UInt64 timeStamp; UInt16 length; Byte data[]。次のパケットは 4 byte 境界。
    base = ctypes.cast(pktlist, ctypes.POINTER(ctypes.c_ubyte))
    count = ctypes.cast(pktlist, ctypes.POINTER(ctypes.c_uint32))[0]
    off = 4
    data = bytearray()
    for _ in range(min(count, 64)):
        length = base[off + 8] | (base[off + 9] << 8)
        if length == 0 or length > 1024:
            break
        data.extend(base[off + 10 + i] for i in range(length))
        off += (10 + length + 3) & ~3
    source = (src_refcon or 0) - 1
    if verbose:
        print(f"      <- in[{source}] {hexs(data)}")
    with lock:
        feed(source, data)


callback = MIDIReadProc(read_proc)


class Host:
    def __init__(self):
        client = ctypes.c_uint32()
        if cm.MIDIClientCreate(cfstr("slink2-probe"), None, None, ctypes.byref(client)):
            raise RuntimeError("MIDIClientCreate に失敗しました")
        self.sources = [cm.MIDIGetSource(i) for i in range(cm.MIDIGetNumberOfSources())]
        self.destinations = [cm.MIDIGetDestination(i) for i in range(cm.MIDIGetNumberOfDestinations())]
        inport = ctypes.c_uint32()
        cm.MIDIInputPortCreate(client, cfstr("in"), callback, None, ctypes.byref(inport))
        for i, source in enumerate(self.sources):
            cm.MIDIPortConnectSource(inport, ctypes.c_uint32(source), ctypes.c_void_p(i + 1))
        self.outport = ctypes.c_uint32()
        cm.MIDIOutputPortCreate(client, cfstr("out"), ctypes.byref(self.outport))
        self.next_tid = 1

    def new_tid(self):
        tid = self.next_tid
        self.next_tid = self.next_tid % 0x3FFF + 1
        return tid

    def send_raw(self, destination, data):
        buf = ctypes.create_string_buffer(1024)
        pkt = cm.MIDIPacketListInit(buf)
        cm.MIDIPacketListAdd(buf, 1024, pkt, 0, len(data), bytes(data))
        if verbose:
            print(f"      -> out[{destination}] {hexs(data)}")
        cm.MIDISend(self.outport, ctypes.c_uint32(self.destinations[destination]), buf)

    def send(self, destination, command, payload):
        self.send_raw(destination, [0xF0] + MANUFACTURER + [PROTOCOL, command, len(payload)] + payload + [0xF7])

    def take(self, source=None):
        """受信済みの S-LiNK 2.0 メッセージを (入力ポート, コマンド, ペイロード) で取り出す。"""
        out = []
        with lock:
            for s in list(messages):
                if source is not None and s != source:
                    continue
                for m in messages.pop(s):
                    if len(m) >= 6 and m[:3] == MANUFACTURER and m[3] == PROTOCOL and m[5] == len(m) - 6 <= 66:
                        out.append((s, m[4], m[6:]))
                    elif verbose:
                        print(f"      (S-LiNK 2.0 でない、または長さが不正な SysEx を破棄: {hexs(m)})")
        return out

    def discover(self):
        """HELLO で入出力ポートの組を確定する。[(出力, 入力, version_minor, function_table_revision)]"""
        found = {}
        pending = {}
        for attempt in range(3):
            for d in range(len(self.destinations)):
                if d not in found:
                    tid = self.new_tid()
                    pending[tid] = d
                    self.send(d, HELLO, u14(tid))
            deadline = time.time() + 1.0
            while time.time() < deadline:
                for s, command, p in self.take():
                    tid = decode("U14", p[:2]) if len(p) >= 5 else None
                    if command == HELLO and tid in pending and pending[tid] not in found:
                        found[pending[tid]] = (s, p[2], decode("U14", p[3:5]))
                time.sleep(0.01)
            if len(found) == len(self.destinations):
                break                   # 応答のないポートには、1 秒待ってから再送する（最大 2 回）
        return [(d, s, minor, rev) for d, (s, minor, rev) in sorted(found.items())]


class Connection:
    def __init__(self, host, destination, source):
        self.host, self.destination, self.source = host, destination, source
        self.last_latency = 0.0

    def request(self, command, fields, timeout=0.1):
        """リクエストを送り、(コマンド, transaction_id より後のペイロード) を返す。応答なしは None。"""
        tid = self.host.new_tid()
        start = time.time()
        self.host.send(self.destination, command, u14(tid) + fields)
        deadline = start + timeout
        while time.time() < deadline:
            for _, rcommand, p in self.host.take(self.source):
                if len(p) >= 2 and decode("U14", p[:2]) == tid:
                    if rcommand == PENDING and len(p) >= 8:
                        deadline = time.time() + decode("U14", p[6:8]) / 1000
                        continue
                    self.last_latency = time.time() - start
                    return rcommand, p[2:]
            time.sleep(0.001)
        return None

    def text(self, command):
        r = self.request(command, [])
        return describe(r) if r is None or r[0] != command else bytes(r[1]).decode("ascii", "replace")


def describe(response):
    if response is None:
        return "（100 ms 以内に応答なし）"
    command, p = response
    if command == ERROR and len(p) >= 5:
        return f"ERROR({ERROR_NAMES.get(p[4], hex(p[4]))})"
    if command == ACK:
        return "ACK"
    return f"コマンド 0x{command:02X}: {hexs(p)}"


def format_value(fid, exponent, value):
    name, unit, kinds = FUNCTIONS.get(fid, (None, "", None))
    if kinds is None or len(value) != sum(TYPE_BYTES[k] for k in kinds):
        return hexs(value)
    parts, off = [], 0
    for kind in kinds:
        v = decode(kind, value[off:off + TYPE_BYTES[kind]])
        off += TYPE_BYTES[kind]
        parts.append(f"{v * 10 ** exponent:.{max(0, -exponent)}f}" if exponent else str(v))
    return " / ".join(parts) + (" " + unit if unit else "")


def main():
    global verbose
    ap = argparse.ArgumentParser(description="S-LiNK 2.0 の実機確認 (macOS)")
    ap.add_argument("-v", "--verbose", action="store_true", help="送受信したバイト列を表示する")
    ap.add_argument("--watch", type=float, metavar="秒", help="指定した秒数だけ読み続ける")
    ap.add_argument("--servo", nargs=2, type=int, metavar=("PORT", "度"))
    ap.add_argument("--level", nargs=2, type=float, metavar=("PORT", "%"))
    ap.add_argument("--timeout-test", type=int, metavar="PORT")
    args = ap.parse_args()
    verbose = args.verbose

    host = Host()
    print("MIDI ポート")
    for i, d in enumerate(host.destinations):
        print(f"  out[{i}] {endpoint_name(d)}")
    for i, s in enumerate(host.sources):
        print(f"  in[{i}]  {endpoint_name(s)}")
    pairs = host.discover()
    if not pairs:
        print("\nHELLO に応答する機器がありません")
        return 1

    for destination, source, minor, revision in pairs:
        c = Connection(host, destination, source)
        print(f"\nS-LiNK 2.0 デバイス: out[{destination}] / in[{source}]"
              f"  version_minor={minor} function_table_revision={revision}")
        if minor < 2:
            print("  規格書 版 0.4 より前の機器です（version_minor < 2）。これ以上は問い合わせません")
            continue
        print(f"  MODEL_ID          {c.text(MODEL_ID)}")
        print(f"  DEVICE_ID         {c.text(DEVICE_ID)}")
        print(f"  FIRMWARE_VERSION  {c.text(FIRMWARE_VERSION)}")

        channels, index, total = [], 0, None
        while total is None or index < total:
            r = c.request(CAPABILITY, [index])
            if r is None or r[0] != CAPABILITY:
                print(f"  CAPABILITY(index={index}): {describe(r)}")
                return 1
            total, size, body = r[1][0], r[1][2], r[1][3:]
            if size != 8 or len(body) % size or not 0 < len(body) // size <= total - index:
                if total == 0:
                    break
                print(f"  CAPABILITY(index={index}) のディスクリプターが不正: {hexs(r[1])}")
                return 1
            for i in range(0, len(body), size):
                d = body[i:i + size]
                channels.append({"fid": decode("U14", d[0:2]), "port": d[2], "flags": d[3], "bits": d[4],
                                 "ref": decode("U14", d[5:7]), "exp": d[7] - 0x80 if d[7] >= 0x40 else d[7]})
            index += len(body) // size

        names = {}
        for port in sorted({ch["port"] for ch in channels}):
            r = c.request(PORT_NAME, [port])
            if r and r[0] == PORT_NAME:
                t = r[1][1:]
                names[port] = bytes(t[i] | (t[i + 1] << 4) for i in range(0, len(t) - 1, 2)).decode("utf-8", "replace")
            else:
                names[port] = f"port {port}"

        # 利用状況（任意）と、開放時電圧・等価抵抗（任意）
        status = {}
        r = c.request(CHANNEL_STATUS, [])
        if r and r[0] == CHANNEL_STATUS and len(r[1]) >= 3:
            for i in range(min(r[1][2], len(channels))):
                if i // 3 < len(r[1]) - 3:
                    status[i] = ["不明", "利用可", "未接続", "無効"][(r[1][3 + i // 3] >> (i % 3 * 2)) & 3]
        for ch in channels:
            r = c.request(CHANNEL_ELECTRICAL, u14(ch["fid"]) + [ch["port"]])
            if r and r[0] == CHANNEL_ELECTRICAL and len(r[1]) >= 10 and r[1][3] == 0x10:
                ch["pull"] = (decode("U14", r[1][4:6]), decode("U28", r[1][6:10]))

        def label(ch):
            return f"{names[ch['port']]}（port {ch['port']}）{FUNCTIONS.get(ch['fid'], ('0x%04X' % ch['fid'],))[0]}"

        print(f"  チャンネル {len(channels)} 件")
        for ch in channels:
            extra = []
            if ch["bits"]:
                extra.append(f"{ch['bits']} bit / {ch['ref']} mV")
            if "pull" in ch:
                extra.append(f"pull {ch['pull'][0]} mV / {ch['pull'][1]} ohm")
            place = ["—", "内蔵", "外付け", "—"][(ch["flags"] >> 3) & 3]
            state = status.get(channels.index(ch), "")
            print(f"    {'出力' if ch['flags'] & 1 else '入力'}  {place:<3} {label(ch):<36} exponent {ch['exp']:>2}  {state}  {'  '.join(extra)}")

        def read_all():
            worst = 0.0
            for ch in channels:
                if ch["flags"] & 1 or ch["fid"] == 0x0101:      # プルアップ付きの読み取りは端子の状態を変えるので既定では省く
                    continue
                r = c.request(READ, u14(ch["fid"]) + [ch["port"]])
                worst = max(worst, c.last_latency)
                shown = format_value(ch["fid"], ch["exp"], r[1][3:]) if r and r[0] == READ else describe(r)
                print(f"    {label(ch):<36} {shown}")
            print(f"    （応答までの最大時間 {worst * 1000:.1f} ms）")

        print("  READ")
        read_all()
        end = time.time() + (args.watch or 0)
        while time.time() < end:
            time.sleep(0.5)
            print()
            read_all()

        def drive(fid, port, raw, what):
            r = c.request(WRITE, u14(fid) + [port] + u14(raw))
            print(f"  WRITE {what}: {describe(r)}")
            return bool(r and r[0] == ACK)

        def hold_and_release(port):
            r = c.request(READ, u14(0x0102) + [port])
            print(f"  駆動中の READ(ANALOG_IN): {describe(r)}  ← ROLE_CONFLICT が正しい")
            for _ in range(6):                               # 500 ms ごとに KEEPALIVE を送って 3 秒保持
                time.sleep(0.5)
                c.request(KEEPALIVE, [])
            print(f"  PORT_RELEASE: {describe(c.request(PORT_RELEASE, [port]))}")

        if args.servo and drive(0x1001, args.servo[0], args.servo[1], f"SERVO port {args.servo[0]} = {args.servo[1]} 度"):
            hold_and_release(args.servo[0])
        if args.level and drive(0x1000, int(args.level[0]), round(args.level[1] * 100),
                                f"LEVEL port {int(args.level[0])} = {args.level[1]} %"):
            hold_and_release(int(args.level[0]))
        if args.timeout_test is not None and drive(0x1000, args.timeout_test, 10000, f"LEVEL port {args.timeout_test} = 100 %"):
            print("  送信を 2.5 秒止めます（この間に出力が止まるはず）")
            time.sleep(2.5)
            r = c.request(READ, u14(0x0102) + [args.timeout_test])
            ok = bool(r and r[0] == READ)
            print(f"  途絶後の READ(ANALOG_IN): {describe(r) if not ok else '値を返した'}"
                  f"  ← {'解放されている' if ok else '解放されていない'}")
    return 0


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    # 通常の終了処理を通すと、片づけの最中に CoreMIDI の受信スレッドがコールバックを呼び、
    # Python が落ちることがある（「Python が予期しない理由で終了しました」）。片づけを通さずに終える
    os._exit(code or 0)
