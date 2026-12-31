/**
 * S-LiNK 2.0 ターゲット FW（micro:bit / MakeCode static TypeScript）
 *
 * 役割: serial(= インターフェースチップへの UART)で S-LiNK 2.0 のリクエストを受け、
 * レスポンスを返す。インターフェース側の改造 DAPLink が UART のバイト列を USB-MIDI に
 * 詰め替える。規格は s-link-spec の「S-LiNK 2.0 規格書」「機能表」版 0.6 に従う。
 * コメント中の「§」は規格書の箇条番号。
 *
 *   メッセージ: F0 00 40 08 02 <コマンド> <payload_length> <ペイロード...> F7
 *
 * 実装するコマンド: HELLO / MODEL_ID / DEVICE_ID / FIRMWARE_VERSION / CAPABILITY /
 *   CHANNEL_STATUS / CHANNEL_ELECTRICAL / PORT_NAME / KEEPALIVE / READ / WRITE /
 *   PORT_RELEASE と、応答の ACK / ERROR。
 * 実装しないもの: 状態変化通知（INPUT_SUBSCRIBE / INPUT_UNSUBSCRIBE → UNSUPPORTED_COMMAND）、
 *   PENDING（すべて 100 ms 以内に応答するため不要）。
 *
 * デバイスはリクエストを受けるまで何も送らない。
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// --- 機器情報 ---------------------------------------------------------------
const MODEL_ID_STR = "education.s-link.microbit-s-link"
const FIRMWARE_VERSION_STR = "0.2.4"
const VERSION_MINOR = 2                    // 規格書 版 0.4
const FUNCTION_TABLE_REVISION = 1          // 機能表 版 0.4

// --- コマンド番号（§5.1）----------------------------------------------------
const CMD_HELLO = 0x00
const CMD_MODEL_ID = 0x01
const CMD_DEVICE_ID = 0x02
const CMD_FIRMWARE_VERSION = 0x03
const CMD_CAPABILITY = 0x04
const CMD_CHANNEL_STATUS = 0x05
const CMD_CHANNEL_ELECTRICAL = 0x06
const CMD_PORT_NAME = 0x07
const CMD_KEEPALIVE = 0x08
const CMD_ACK = 0x09
const CMD_ERROR = 0x0A
const CMD_PENDING = 0x0B
const CMD_READ = 0x10
const CMD_INPUT_EVENT = 0x13
const CMD_WRITE = 0x20
const CMD_PORT_RELEASE = 0x21

// --- エラーコード（§5.14）---------------------------------------------------
const ERR_BAD_REQUEST = 0x01
const ERR_UNSUPPORTED_FUNCTION_ID = 0x02
const ERR_BAD_PORT = 0x03
const ERR_ROLE_CONFLICT = 0x06
const ERR_DEVICE_RESET = 0x08
const ERR_UNSUPPORTED_COMMAND = 0x09

const FID_NONE = 0x3FFF
const PORT_NONE = 0x7F
const MAX_PAYLOAD = 66
const DESCRIPTOR_BYTES = 8
const MAX_DESCRIPTORS = 7                  // floor((66 - 5) / 8)

// --- 機能番号（機能表）-------------------------------------------------------
const FID_DIGITAL_IN = 0x0100
const FID_DIGITAL_IN_PU = 0x0101
const FID_ANALOG_IN = 0x0102
const FID_ILLUM = 0x0300
const FID_TEMP = 0x0304
const FID_ACCEL = 0x0403
const FID_BUTTON = 0x0500
const FID_LEVEL = 0x1000
const FID_SERVO = 0x1001

// --- 割り当て先（port）-------------------------------------------------------
//   0-2: 端子 P0 / P1 / P2（入力にも出力にも使える）
//   3-4: ボタン A / B     5: 加速度センサー     6: 温度センサー     7: 明るさセンサー
const PORT_COUNT = 8
const PIN_PORTS = 3
const PORT_BUTTON_A = 3
const PORT_BUTTON_B = 4
const PORT_ACCEL = 5
const PORT_TEMP = 6
const PORT_ILLUM = 7

// PORT_NAME が返す名前（UTF-8）。順に P0 / P1 / P2 / ボタンA / ボタンB / 加速度 / 温度 / 明るさ
const PORT_NAMES: Buffer[] = [
    hex`5030`,
    hex`5031`,
    hex`5032`,
    hex`e3839ce382bfe383b341`,
    hex`e3839ce382bfe383b342`,
    hex`e58aa0e9809fe5baa6`,
    hex`e6b8a9e5baa6`,
    hex`e6988ee3828be38195`
]

const ANALOG_PINS = [AnalogPin.P0, AnalogPin.P1, AnalogPin.P2]
const DIGITAL_PINS = [DigitalPin.P0, DigitalPin.P1, DigitalPin.P2]

// --- 値の換算 ---------------------------------------------------------------
// ANALOG_IN: analogReadPin は 10 bit(0-1023)、基準は電源電圧(公称 3.3 V)。
const ADC_BITS = 10
const ADC_REFERENCE_MV = 3300
// DIGITAL_IN_PU: 内蔵プルアップは公称 13 kΩ(nRF51 / nRF52 のデータシート代表値)。
// CHANNEL_ELECTRICAL の開放時電圧と等価抵抗として返す。
const PULLUP_MV = 3300
const PULLUP_OHM = 13000
// ACCEL: input.acceleration は mg。exponent -3 で 0.001 m/s2 単位にする。
const ACCEL_EXPONENT = -3
const ACCEL_PER_MG = 9.80665
// ILLUM: LED マトリクスの光センサー(0-255)は lx で校正されていないため概算値。
// 係数は実測で合わせること。255 のとき約 1000 lx になる値を仮に置いている。
const ILLUM_LX_PER_LEVEL = 4
// LEVEL: exponent -2(0.01 %)。0-10000 を PWM の 0-1023 に換算する。
const LEVEL_EXPONENT = -2
const LEVEL_MAX = 10000
// SERVO: servoWritePin は 1 度単位なので exponent 0 を宣言する。
const SERVO_MAX = 180

// --- チャンネル一覧（CAPABILITY が返す内容）-----------------------------------
// flags（§5.8）: bit0 = 出力、bit4-3 = 01 内蔵 / 10 外付け
const FLAG_OUTPUT = 0x01
const FLAG_BUILTIN = 0x08
const FLAG_EXTERNAL = 0x10
let chFid: number[] = []
let chPort: number[] = []
let chFlags: number[] = []
let chBits: number[] = []
let chRefMv: number[] = []
let chExp: number[] = []

function addChannel(fid: number, port: number, flags: number, bits: number, refMv: number,
    exp: number): void {
    chFid.push(fid)
    chPort.push(port)
    chFlags.push(flags)
    chBits.push(bits)
    chRefMv.push(refMv)
    chExp.push(exp)
}

// 端子 P0-P2 は、つなぐものが機器の外にあるので「外付け」と宣言する
for (let p = 0; p < PIN_PORTS; p++) {
    addChannel(FID_ANALOG_IN, p, FLAG_EXTERNAL, ADC_BITS, ADC_REFERENCE_MV, 0)
    addChannel(FID_DIGITAL_IN, p, FLAG_EXTERNAL, 0, 0, 0)
    addChannel(FID_DIGITAL_IN_PU, p, FLAG_EXTERNAL, 0, 0, 0)
    addChannel(FID_LEVEL, p, FLAG_EXTERNAL | FLAG_OUTPUT, 0, 0, LEVEL_EXPONENT)
    addChannel(FID_SERVO, p, FLAG_EXTERNAL | FLAG_OUTPUT, 0, 0, 0)
}
addChannel(FID_BUTTON, PORT_BUTTON_A, FLAG_BUILTIN, 0, 0, 0)
addChannel(FID_BUTTON, PORT_BUTTON_B, FLAG_BUILTIN, 0, 0, 0)
addChannel(FID_ACCEL, PORT_ACCEL, FLAG_BUILTIN, 0, 0, ACCEL_EXPONENT)
addChannel(FID_TEMP, PORT_TEMP, FLAG_BUILTIN, 0, 0, 0)
addChannel(FID_ILLUM, PORT_ILLUM, FLAG_BUILTIN, 0, 0, 0)

// --- 割り当て先の状態（§7）---------------------------------------------------
const STATE_RELEASED = 0
const STATE_INPUT = 1
const STATE_OUTPUT = 2
let portState: number[] = []
// 端子(port 0-2)が今どの入力設定になっているか。設定が変わるときだけ切り替える。
const PIN_NONE = 0
const PIN_ANALOG = 1
const PIN_DIGITAL = 2
const PIN_DIGITAL_PU = 3
let pinConfig: number[] = []
for (let p = 0; p < PORT_COUNT; p++) {
    portState.push(STATE_RELEASED)
    pinConfig.push(PIN_NONE)
}

// 起動後、CAPABILITY(index = 0) に正常レスポンスを返したか（§9 の 4）
let capabilityRead = false
// 最後に形式の整ったリクエストを受けた時刻(ms)。通信途絶の監視に使う（§8）
let lastRequestTime = 0
const LINK_TIMEOUT_MS = 2000

// --- 送信 -------------------------------------------------------------------
let out: number[] = []

function putU14(v: number): void {
    out.push(v & 0x7F)
    out.push((v >> 7) & 0x7F)
}

function putU28(v: number): void {
    out.push(v & 0x7F)
    out.push((v >> 7) & 0x7F)
    out.push((v >> 14) & 0x7F)
    out.push((v >> 21) & 0x7F)
}

function putS28(v: number): void {
    if (v > 134217727) v = 134217727
    if (v < -134217728) v = -134217728
    if (v < 0) v += 0x10000000
    putU28(v)
}

function putS7(v: number): void {
    out.push(v < 0 ? v + 0x80 : v)
}

function putAscii(s: string): void {
    for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0x7F)
}

// out に積んだペイロードを 1 メッセージとして送る
function sendMessage(cmd: number): void {
    const n = out.length
    const buf = pins.createBuffer(n + 8)
    buf.setUint8(0, 0xF0)
    buf.setUint8(1, 0x00)
    buf.setUint8(2, 0x40)
    buf.setUint8(3, 0x08)
    buf.setUint8(4, 0x02)
    buf.setUint8(5, cmd)
    buf.setUint8(6, n)
    for (let i = 0; i < n; i++) buf.setUint8(7 + i, out[i] & 0x7F)
    buf.setUint8(7 + n, 0xF7)
    serial.writeBuffer(buf)
}

// 受信中リクエストの transaction_id（受け取った 2 byte をそのまま返す）
let tid0 = 0
let tid1 = 0

function beginResponse(): void {
    out = [tid0, tid1]
}

function sendError(cmd: number, fid: number, port: number, code: number): void {
    beginResponse()
    out.push(cmd)
    putU14(fid)
    out.push(port)
    out.push(code)
    sendMessage(CMD_ERROR)
}

function sendAck(cmd: number, fid: number, port: number): void {
    beginResponse()
    out.push(cmd)
    putU14(fid)
    out.push(port)
    sendMessage(CMD_ACK)
}

// --- 端子の操作 --------------------------------------------------------------
// 解放状態にする。端子はプルなしのデジタル入力(高インピーダンス)に戻し、PWM も止まる。
function releasePort(port: number): void {
    if (port < PIN_PORTS && portState[port] != STATE_RELEASED) {
        pins.setPull(DIGITAL_PINS[port], PinPullMode.PullNone)
        pins.digitalReadPin(DIGITAL_PINS[port])
        pinConfig[port] = PIN_NONE
    }
    portState[port] = STATE_RELEASED
}

function readDigital(port: number, config: number): number {
    if (pinConfig[port] != config) {
        pins.setPull(DIGITAL_PINS[port],
            config == PIN_DIGITAL_PU ? PinPullMode.PullUp : PinPullMode.PullNone)
        pinConfig[port] = config
    }
    return pins.digitalReadPin(DIGITAL_PINS[port]) ? 1 : 0
}

// チャンネルの値を読み、out に積む
function readValue(fid: number, port: number): void {
    if (fid == FID_ANALOG_IN) {
        pinConfig[port] = PIN_ANALOG
        putU28(pins.analogReadPin(ANALOG_PINS[port]))
    } else if (fid == FID_DIGITAL_IN) {
        out.push(readDigital(port, PIN_DIGITAL))
    } else if (fid == FID_DIGITAL_IN_PU) {
        out.push(readDigital(port, PIN_DIGITAL_PU))
    } else if (fid == FID_BUTTON) {
        out.push(input.buttonIsPressed(port == PORT_BUTTON_A ? Button.A : Button.B) ? 1 : 0)
    } else if (fid == FID_ACCEL) {
        putS28(Math.round(input.acceleration(Dimension.X) * ACCEL_PER_MG))
        putS28(Math.round(input.acceleration(Dimension.Y) * ACCEL_PER_MG))
        putS28(Math.round(input.acceleration(Dimension.Z) * ACCEL_PER_MG))
    } else if (fid == FID_TEMP) {
        putS28(input.temperature())
    } else if (fid == FID_ILLUM) {
        putU28(input.lightLevel() * ILLUM_LX_PER_LEVEL)
    }
}

// --- リクエストの処理 --------------------------------------------------------
// 受信バッファ: off 1(Manufacturer ID の先頭)から F7 の直前までを保持する。
//   添字 0-2 = 00 40 08、3 = Protocol ID、4 = コマンド、5 = payload_length、6- = ペイロード
const RX_HEADER = 6
const RX_MAX = RX_HEADER + MAX_PAYLOAD
let rx = pins.createBuffer(RX_MAX)
let rxLen = 0
let rxOverflow = false
let inSysex = false

function isDeviceOnlyCommand(cmd: number): boolean {
    return cmd == CMD_ACK || cmd == CMD_ERROR || cmd == CMD_PENDING || cmd == CMD_INPUT_EVENT
}

// (function_id, port) のチャンネル番号を返す。
//   -1 = その機能番号をどの port にも宣言していない、-2 = 機能番号はあるがその組がない
function findChannel(fid: number, port: number): number {
    let known = false
    for (let i = 0; i < chFid.length; i++) {
        if (chFid[i] == fid) {
            if (chPort[i] == port) return i
            known = true
        }
    }
    return known ? -2 : -1
}

function handleCapability(index: number): void {
    const total = chFid.length
    if (index >= total) {
        sendError(CMD_CAPABILITY, FID_NONE, PORT_NONE, ERR_BAD_REQUEST)
        return
    }
    let n = total - index
    if (n > MAX_DESCRIPTORS) n = MAX_DESCRIPTORS
    beginResponse()
    out.push(total)
    out.push(index)
    out.push(DESCRIPTOR_BYTES)
    for (let i = index; i < index + n; i++) {
        putU14(chFid[i])
        out.push(chPort[i])
        out.push(chFlags[i])
        out.push(chBits[i])
        putU14(chRefMv[i])
        putS7(chExp[i])
    }
    sendMessage(CMD_CAPABILITY)
    if (index == 0) capabilityRead = true
}

// 利用状況（§5.9）。一覧は固定なので capability_revision は 0 のまま。
// 内蔵のチャンネルは「利用可」(01)、端子は接続先を識別できないので「不明」(00)
function handleChannelStatus(): void {
    if (!capabilityRead) {
        sendError(CMD_CHANNEL_STATUS, FID_NONE, PORT_NONE, ERR_DEVICE_RESET)
        return
    }
    const total = chFid.length
    beginResponse()
    putU14(0)
    out.push(total)
    for (let i = 0; i < total; i += 3) {
        let b = 0
        for (let j = 0; j < 3 && i + j < total; j++) {
            if (chFlags[i + j] & FLAG_BUILTIN) b |= 1 << (j * 2)
        }
        out.push(b)
    }
    sendMessage(CMD_CHANNEL_STATUS)
}

// 信号端子の電気特性（§5.10）。返すのは DIGITAL_IN_PU の開放時電圧と等価抵抗だけ
function handleChannelElectrical(fid: number, port: number): void {
    const ch = findChannel(fid, port)
    if (ch == -1) {
        sendError(CMD_CHANNEL_ELECTRICAL, fid, port, ERR_UNSUPPORTED_FUNCTION_ID)
        return
    }
    if (ch == -2) {
        sendError(CMD_CHANNEL_ELECTRICAL, fid, port, ERR_BAD_PORT)
        return
    }
    beginResponse()
    putU14(fid)
    out.push(port)
    if (fid == FID_DIGITAL_IN_PU) {
        out.push(0x10)                            // field_mask bit4: pull_mv / pull_ohm
        putU14(PULLUP_MV)
        putU28(PULLUP_OHM)
    } else {
        out.push(0)
    }
    sendMessage(CMD_CHANNEL_ELECTRICAL)
}

function handlePortName(port: number): void {
    if (port >= PORT_COUNT) {
        sendError(CMD_PORT_NAME, FID_NONE, port, ERR_BAD_PORT)
        return
    }
    beginResponse()
    out.push(port)
    const name = PORT_NAMES[port]
    for (let i = 0; i < name.length; i++) {      // TEXT: 1 byte を下位 4 bit、上位 4 bit の順に送る
        const b = name.getUint8(i)
        out.push(b & 0x0F)
        out.push((b >> 4) & 0x0F)
    }
    sendMessage(CMD_PORT_NAME)
}

function handleRead(fid: number, port: number): void {
    if (!capabilityRead) {
        sendError(CMD_READ, fid, port, ERR_DEVICE_RESET)
        return
    }
    const ch = findChannel(fid, port)
    if (ch == -1) {
        sendError(CMD_READ, fid, port, ERR_UNSUPPORTED_FUNCTION_ID)
    } else if (ch == -2) {
        sendError(CMD_READ, fid, port, ERR_BAD_PORT)
    } else if (chFlags[ch] & FLAG_OUTPUT) {
        sendError(CMD_READ, fid, port, ERR_BAD_REQUEST)
    } else if (portState[port] == STATE_OUTPUT) {
        sendError(CMD_READ, fid, port, ERR_ROLE_CONFLICT)
    } else {
        beginResponse()
        putU14(fid)
        out.push(port)
        readValue(fid, port)
        portState[port] = STATE_INPUT
        sendMessage(CMD_READ)
    }
}

// valueLen = 値の byte 数。値は rx の RX_HEADER + 5 から始まる
function handleWrite(fid: number, port: number, valueLen: number): void {
    if (!capabilityRead) {
        sendError(CMD_WRITE, fid, port, ERR_DEVICE_RESET)
        return
    }
    const ch = findChannel(fid, port)
    if (ch == -1) {
        sendError(CMD_WRITE, fid, port, ERR_UNSUPPORTED_FUNCTION_ID)
        return
    }
    if (ch == -2) {
        sendError(CMD_WRITE, fid, port, ERR_BAD_PORT)
        return
    }
    // 出力機能は LEVEL と SERVO だけで、どちらも値は U14 が 1 つ
    if (!(chFlags[ch] & FLAG_OUTPUT) || valueLen != 2) {
        sendError(CMD_WRITE, fid, port, ERR_BAD_REQUEST)
        return
    }
    const value = rx.getUint8(RX_HEADER + 5) | (rx.getUint8(RX_HEADER + 6) << 7)
    if (value > (fid == FID_LEVEL ? LEVEL_MAX : SERVO_MAX)) {
        sendError(CMD_WRITE, fid, port, ERR_BAD_REQUEST)     // 値は丸めず、範囲外は退ける（§5.18）
        return
    }
    if (fid == FID_LEVEL) {
        pins.analogWritePin(ANALOG_PINS[port], Math.idiv(value * 1023 + LEVEL_MAX / 2, LEVEL_MAX))
    } else {
        pins.servoWritePin(ANALOG_PINS[port], value)
    }
    pinConfig[port] = PIN_NONE
    portState[port] = STATE_OUTPUT
    sendAck(CMD_WRITE, fid, port)
}

function handlePortRelease(port: number): void {
    if (!capabilityRead) {
        sendError(CMD_PORT_RELEASE, FID_NONE, port, ERR_DEVICE_RESET)
        return
    }
    if (port >= PORT_COUNT) {
        sendError(CMD_PORT_RELEASE, FID_NONE, port, ERR_BAD_PORT)
        return
    }
    releasePort(port)
    sendAck(CMD_PORT_RELEASE, FID_NONE, port)
}

function deviceIdString(): string {
    const digits = "0123456789ABCDEF"
    const serialNumber = control.deviceSerialNumber()
    let s = ""
    for (let shift = 28; shift >= 0; shift -= 4) {
        s = s + digits.charAt((serialNumber >> shift) & 0x0F)
    }
    return s
}

// F7 まで受信した 1 メッセージを処理する（§4.4 の受信手順 3-4、§5.14.2 の判定順）
function processMessage(): void {
    // Manufacturer ID と Protocol ID が違うものは S-LiNK 2.0 として扱わない
    if (rxLen < 4) return
    if (rx.getUint8(0) != 0x00 || rx.getUint8(1) != 0x40 || rx.getUint8(2) != 0x08) return
    if (rx.getUint8(3) != 0x02) return
    if (rxLen < 5) return
    const cmd = rx.getUint8(4)
    const len = rxLen - RX_HEADER                 // 実際のペイロード長（長さフィールドがなければ負）
    if (rxLen >= RX_HEADER + 2) {
        tid0 = rx.getUint8(RX_HEADER)
        tid1 = rx.getUint8(RX_HEADER + 1)
    }

    // 枠の長さ違反。transaction_id を確認できるリクエストにだけ BAD_REQUEST を返す
    if (rxOverflow || len < 0 || rx.getUint8(5) > MAX_PAYLOAD || rx.getUint8(5) != len) {
        if (!isDeviceOnlyCommand(cmd) && len >= 2) {
            sendError(cmd, FID_NONE, PORT_NONE, ERR_BAD_REQUEST)
        }
        return
    }
    // デバイス送信専用のコマンドと、transaction_id を読み取れない短いメッセージは破棄
    if (isDeviceOnlyCommand(cmd) || len < 2) return

    // ここまで来たメッセージは、形式の整ったリクエスト。このあと ERROR を返す場合も含めて、
    // 通信途絶の監視時間を更新する（§8）
    lastRequestTime = input.runningTime()

    // 必須フィールドの長さ。足りなければ BAD_REQUEST（§5.14.2 の判定順 3）
    let need = 2
    if (cmd == CMD_CAPABILITY || cmd == CMD_PORT_NAME || cmd == CMD_PORT_RELEASE) need = 3
    else if (cmd == CMD_READ || cmd == CMD_WRITE || cmd == CMD_CHANNEL_ELECTRICAL) need = 5
    const known = cmd <= CMD_KEEPALIVE || cmd == CMD_READ || cmd == CMD_WRITE || cmd == CMD_PORT_RELEASE
    if (!known) {
        sendError(cmd, FID_NONE, PORT_NONE, ERR_UNSUPPORTED_COMMAND)   // 状態変化通知もここ
        return
    }
    if (len < need) {
        // 受信できた欄だけを返す（§5.14）。機能番号が 2 byte そろっていれば、その値。
        // port が届いていれば必須フィールドは足りているので、ここでは port は常に「該当なし」
        let fid = FID_NONE
        if ((cmd == CMD_READ || cmd == CMD_WRITE || cmd == CMD_CHANNEL_ELECTRICAL) && len >= 4) {
            fid = rx.getUint8(RX_HEADER + 2) | (rx.getUint8(RX_HEADER + 3) << 7)
        }
        sendError(cmd, fid, PORT_NONE, ERR_BAD_REQUEST)
        return
    }

    const a = rx.getUint8(RX_HEADER + 2)          // 3 番目のフィールド（index / port / function_id 下位）
    if (cmd == CMD_HELLO) {
        beginResponse()
        out.push(VERSION_MINOR)
        putU14(FUNCTION_TABLE_REVISION)
        sendMessage(CMD_HELLO)
    } else if (cmd == CMD_MODEL_ID) {
        beginResponse()
        putAscii(MODEL_ID_STR)
        sendMessage(CMD_MODEL_ID)
    } else if (cmd == CMD_DEVICE_ID) {
        beginResponse()
        putAscii(deviceIdString())
        sendMessage(CMD_DEVICE_ID)
    } else if (cmd == CMD_FIRMWARE_VERSION) {
        beginResponse()
        putAscii(FIRMWARE_VERSION_STR)
        sendMessage(CMD_FIRMWARE_VERSION)
    } else if (cmd == CMD_CAPABILITY) {
        handleCapability(a)
    } else if (cmd == CMD_CHANNEL_STATUS) {
        handleChannelStatus()
    } else if (cmd == CMD_PORT_NAME) {
        handlePortName(a)
    } else if (cmd == CMD_KEEPALIVE) {
        beginResponse()
        sendMessage(CMD_KEEPALIVE)
    } else if (cmd == CMD_PORT_RELEASE) {
        handlePortRelease(a)
    } else {
        const fid = a | (rx.getUint8(RX_HEADER + 3) << 7)
        const port = rx.getUint8(RX_HEADER + 4)
        if (cmd == CMD_READ) handleRead(fid, port)
        else if (cmd == CMD_CHANNEL_ELECTRICAL) handleChannelElectrical(fid, port)
        else handleWrite(fid, port, len - 5)
    }
}

// 受信 1 byte の処理（§4.4 の受信手順 1-2 と、SysEx 途中のステータスの扱い）
function handleByte(b: number): void {
    if (b >= 0xF8) return                         // System Real Time は位置も長さも変えない
    if (b == 0xF0) {
        inSysex = true
        rxLen = 0
        rxOverflow = false
        return
    }
    if (!inSysex) return                          // S-LiNK 以外の MIDI メッセージは読み飛ばす
    if (b == 0xF7) {
        inSysex = false
        processMessage()
        return
    }
    if (b & 0x80) {                               // ほかのステータス: 途中の SysEx は応答せず破棄
        inSysex = false
        return
    }
    if (rxLen < RX_MAX) rx.setUint8(rxLen++, b)
    else rxOverflow = true                        // 上限超過。以後は蓄積せず F7 まで読み捨てる
}

// 受信と通信途絶の監視。1 回の呼び出しで受信済みの分をすべて処理する
function poll(): void {
    const data = serial.readBuffer(0)
    for (let i = 0; i < data.length; i++) handleByte(data.getUint8(i))

    // リクエストが 2 秒途絶えたら、出力状態の割り当て先を解放する（§8）
    if (input.runningTime() - lastRequestTime >= LINK_TIMEOUT_MS) {
        for (let p = 0; p < PIN_PORTS; p++) {
            if (portState[p] == STATE_OUTPUT) releasePort(p)
        }
    }
}

// --- 初期化 -----------------------------------------------------------------
// 通信速度は、インターフェース FW の MIDI ブリッジと一致させる。
// micro:bit V1 だけ 38400 bps に下げる。V1 では、LED の表示の割りこみが UART の受信の割りこみを
// 待たせる時間が長く、115200 bps では受信があふれてリクエストが壊れることがあった
// （全入力を 500 ms ごとに読んで 0.3〜0.6 %。38400 bps では 8344 回で 0 件）。
const IS_V1 = control.hardwareVersion().charAt(0) == "1"
serial.setBaudRate(IS_V1 ? BaudRate.BaudRate38400 : BaudRate.BaudRate115200)
// V1 では serial.redirectToUSB() を呼ばない。シリアルは初めから USB 側につながっている。
// V1 では、呼ぶと UART が初期化しなおされ、それまでに届いていた 1 byte を読まないまま
// 受信の印だけが消える。そうなると、リセットするまで何も受信できない
// （ホストが送信している最中に起動すると起きた）。
if (!IS_V1) serial.redirectToUSB()
serial.setRxBufferSize(250)                       // 既定の 20 byte では連続するリクエストがあふれる
serial.setTxBufferSize(128)

// 光センサーは LED マトリクスを流用する。表示を有効にし、最初の読み出し(0 を返す)を済ませておく
led.enable(true)
basic.clearScreen()
input.lightLevel()

// basic.forever は 1 周ごとに 20 ms 待つため、応答を速くするよう専用のループを回す
control.inBackground(function () {
    while (true) {
        poll()
        basic.pause(1)
    }
})
