#!/usr/bin/env node
/**
 * target_firmware/main.ts のプロトコル処理を、実機なしで確かめるテスト。
 *
 * firmware_sim.js の模擬環境で main.ts を動かし、リクエストのバイト列を与えて、
 * 返ってきたバイト列を規格書の記載と照合する。端子の電気的な動作と USB-MIDI の
 * 経路は対象外（実機で確認する）。
 *
 * 使い方: node tools/test_firmware.js
 */
const { boot } = require('./firmware_sim')

// --- バイト列の組み立てと照合 --------------------------------------------------
const hexOf = bytes => bytes.map(b => b.toString(16).toUpperCase().padStart(2, '0')).join(' ')
const fromHex = s => s.trim().split(/\s+/).map(h => parseInt(h, 16))
const u14 = v => [v & 0x7F, (v >> 7) & 0x7F]
const msg = (cmd, payload) => [0xF0, 0x00, 0x40, 0x08, 0x02, cmd, payload.length, ...payload, 0xF7]
const errorMsg = (tid, cmd, fid, port, code) => msg(0x0A, [...u14(tid), cmd, ...u14(fid), port, code])
const ackMsg = (tid, cmd, fid, port) => msg(0x09, [...u14(tid), cmd, ...u14(fid), port])
const s28 = bytes => {
    const v = bytes[0] | (bytes[1] << 7) | (bytes[2] << 14) | (bytes[3] << 21)
    return v >= 0x8000000 ? v - 0x10000000 : v
}

let failures = 0
let checks = 0
function check(name, actual, expected) {
    checks++
    const a = Array.isArray(actual) ? hexOf(actual) : String(actual)
    const e = Array.isArray(expected) ? hexOf(expected) : String(expected)
    if (a !== e) {
        failures++
        console.log(`NG  ${name}\n      期待: ${e}\n      実際: ${a}`)
    }
}

const BAD_REQUEST = 1, UNSUPPORTED_FUNCTION_ID = 2, BAD_PORT = 3, ROLE_CONFLICT = 6, DEVICE_RESET = 8, UNSUPPORTED_COMMAND = 9
const HELLO = 0x00, CAPABILITY = 0x04, CHANNEL_STATUS = 0x05, CHANNEL_ELECTRICAL = 0x06, PORT_NAME = 0x07, KEEPALIVE = 0x08, READ = 0x10, WRITE = 0x20, PORT_RELEASE = 0x21
const NONE = 0x3FFF
const capability0 = msg(CAPABILITY, [1, 0, 0])
const read = (tid, fid, port) => msg(READ, [...u14(tid), ...u14(fid), port])
const write = (tid, fid, port, value) => msg(WRITE, [...u14(tid), ...u14(fid), port, ...value])

// --- 起動直後と HELLO（規格書 4.1 のバイト列の例）------------------------------
let d = boot()
check('起動直後は何も送らない', d.idle(5000), [])
check('HELLO（規格書の例）', d.send(fromHex('F0 00 40 08 02 00 02 01 00 F7')), fromHex('F0 00 40 08 02 00 05 01 00 02 01 00 F7'))
check('HELLO の途中に Timing Clock', d.send(fromHex('F0 00 40 08 02 00 02 01 F8 00 F7')), fromHex('F0 00 40 08 02 00 05 01 00 02 01 00 F7'))
check('transaction_id をそのまま返す', d.send(msg(HELLO, u14(0x3ABC))), msg(HELLO, [...u14(0x3ABC), 2, 1, 0]))
check('2 つのリクエストが続けて届く', d.send([...msg(HELLO, u14(5)), ...msg(KEEPALIVE, u14(6))]), [...msg(HELLO, [...u14(5), 2, 1, 0]), ...msg(KEEPALIVE, u14(6))])
check('メッセージが分割して届く（前半）', d.send(fromHex('F0 00 40 08 02 00')), [])
check('メッセージが分割して届く（後半）', d.send(fromHex('02 07 00 F7')), msg(HELLO, [7, 0, 2, 1, 0]))

// --- 対象外のメッセージ -------------------------------------------------------
check('他社の SysEx は無視', d.send(fromHex('F0 00 40 09 02 00 02 01 00 F7')), [])
check('知らない Protocol ID は無視', d.send(fromHex('F0 00 40 08 01 0D F7')), [])
check('ACK を受けても応答しない', d.send(ackMsg(1, WRITE, 0x1000, 0)), [])
check('INPUT_EVENT を受けても応答しない', d.send(msg(0x13, new Array(20).fill(0))), [])
check('Note On などは読み飛ばす', d.send([0x90, 0x3C, 0x40, 0xE0, 0x00, 0x40]), [])
check('SysEx の途中に別のステータスが来たら破棄', d.send(fromHex('F0 00 40 08 02 00 02 01 90 00 F7')), [])
check('破棄の後も次のメッセージを処理できる', d.send(msg(HELLO, u14(9))), msg(HELLO, [9, 0, 2, 1, 0]))

// --- 枠の長さ違反（4.1）-------------------------------------------------------
check('payload_length が実際より大きい', d.send(fromHex('F0 00 40 08 02 00 03 01 00 F7')), errorMsg(1, HELLO, NONE, 0x7F, BAD_REQUEST))
check('payload_length が実際より小さい', d.send(fromHex('F0 00 40 08 02 00 02 01 00 00 F7')), errorMsg(1, HELLO, NONE, 0x7F, BAD_REQUEST))
check('payload_length が 66 を超える', d.send([0xF0, 0, 0x40, 8, 2, HELLO, 67, 2, 0, ...new Array(65).fill(0), 0xF7]), errorMsg(2, HELLO, NONE, 0x7F, BAD_REQUEST))
check('実際のペイロードが 66 byte を超える', d.send([0xF0, 0, 0x40, 8, 2, HELLO, 66, 3, 0, ...new Array(200).fill(0), 0xF7]), errorMsg(3, HELLO, NONE, 0x7F, BAD_REQUEST))
check('transaction_id を読めない長さ違反には応答しない', d.send(fromHex('F0 00 40 08 02 00 02 01 F7')), [])
check('長さフィールドがない', d.send(fromHex('F0 00 40 08 02 00 F7')), [])
check('ペイロードが 2 byte 未満', d.send(msg(HELLO, [1])), [])
check('上限ちょうどの 66 byte は枠として正しい', d.send(msg(HELLO, [4, 0, ...new Array(64).fill(0)])), msg(HELLO, [4, 0, 2, 1, 0]))

// --- 未対応コマンドと必須フィールド -------------------------------------------
check('INPUT_SUBSCRIBE は UNSUPPORTED_COMMAND', d.send(msg(0x11, [1, 0, ...u14(0x0500), 3, 1, 0, 0, 0, 0, 0])), errorMsg(1, 0x11, NONE, 0x7F, UNSUPPORTED_COMMAND))
check('未割り当てのコマンド', d.send(msg(0x30, u14(8))), errorMsg(8, 0x30, NONE, 0x7F, UNSUPPORTED_COMMAND))
check('READ の port がない（受信した機能番号を返す）', d.send(msg(READ, [1, 0, 0, 2])), errorMsg(1, READ, 0x0100, 0x7F, BAD_REQUEST))
check('READ の機能番号が 1 byte しかない', d.send(msg(READ, [1, 0, 0])), errorMsg(1, READ, NONE, 0x7F, BAD_REQUEST))
check('CAPABILITY の index がない', d.send(msg(CAPABILITY, [1, 0])), errorMsg(1, CAPABILITY, NONE, 0x7F, BAD_REQUEST))

// --- CAPABILITY 前の DEVICE_RESET --------------------------------------------
check('CAPABILITY 前の READ', d.send(read(1, 0x0102, 0)), errorMsg(1, READ, 0x0102, 0, DEVICE_RESET))
check('CAPABILITY 前の WRITE', d.send(write(1, 0x1001, 0, u14(90))), errorMsg(1, WRITE, 0x1001, 0, DEVICE_RESET))
check('CAPABILITY 前の PORT_RELEASE', d.send(msg(PORT_RELEASE, [1, 0, 0])), errorMsg(1, PORT_RELEASE, NONE, 0, DEVICE_RESET))
check('CAPABILITY 前の CHANNEL_STATUS', d.send(msg(CHANNEL_STATUS, [1, 0])), errorMsg(1, CHANNEL_STATUS, NONE, 0x7F, DEVICE_RESET))
check('CAPABILITY 前でも CHANNEL_ELECTRICAL は応答する', d.send(msg(CHANNEL_ELECTRICAL, [1, 0, ...u14(0x0102), 0])), msg(CHANNEL_ELECTRICAL, [1, 0, ...u14(0x0102), 0, 0]))
check('CAPABILITY 前の端子操作はしない', d.pinLog.length, 0)
check('index が total 以上', d.send(msg(CAPABILITY, [1, 0, 20])), errorMsg(1, CAPABILITY, NONE, 0x7F, BAD_REQUEST))
check('index = 0 以外では DEVICE_RESET が解けない', (d.send(msg(CAPABILITY, [1, 0, 7])), d.send(read(1, 0x0102, 0))), errorMsg(1, READ, 0x0102, 0, DEVICE_RESET))

// --- CAPABILITY の内容 --------------------------------------------------------
const channels = []
for (let index = 0; index < 20; index += 7) {
    const n = Math.min(7, 20 - index)
    const r = d.send(msg(CAPABILITY, [2, 0, index]))
    check(`CAPABILITY(index=${index}) の長さ`, r.length, 13 + 8 * n)
    check(`CAPABILITY(index=${index}) のヘッダー`, r.slice(0, 12), [0xF0, 0, 0x40, 8, 2, CAPABILITY, 5 + 8 * n, 2, 0, 20, index, 8])
    for (let i = 12; i < r.length - 1; i += 8) {
        const c = r.slice(i, i + 8)
        channels.push({
            fid: c[0] | (c[1] << 7), port: c[2], flags: c[3], bits: c[4], ref: c[5] | (c[6] << 7),
            exp: c[7] >= 0x40 ? c[7] - 0x80 : c[7],
        })
    }
}
// flags: 0x10 = 外付けの入力、0x11 = 外付けの出力、0x08 = 内蔵の入力
const summary = channels.map(c => `${c.fid.toString(16)}@${c.port}:${c.flags}:${c.bits}:${c.ref}:${c.exp}`).join(' ')
const pin = p => `102@${p}:16:10:3300:0 100@${p}:16:0:0:0 101@${p}:16:0:0:0 1000@${p}:17:0:0:-2 1001@${p}:17:0:0:0`
check('チャンネル一覧', summary, `${pin(0)} ${pin(1)} ${pin(2)} 500@3:8:0:0:0 500@4:8:0:0:0 403@5:8:0:0:-3 304@6:8:0:0:0 300@7:8:0:0:0`)

// --- CHANNEL_STATUS（5.9）と CHANNEL_ELECTRICAL（5.10）--------------------------
// 端子 15 チャンネルは「不明」(00)、内蔵 5 チャンネルは「利用可」(01)。20 チャンネルで 7 byte
check('CHANNEL_STATUS', d.send(msg(CHANNEL_STATUS, [3, 0])), msg(CHANNEL_STATUS, [3, 0, 0, 0, 20, 0, 0, 0, 0, 0, 0x15, 0x05]))
const electrical = (fid, port) => d.send(msg(CHANNEL_ELECTRICAL, [3, 0, ...u14(fid), port]))
check('DIGITAL_IN_PU の開放時電圧と等価抵抗', electrical(0x0101, 1), msg(CHANNEL_ELECTRICAL, [3, 0, ...u14(0x0101), 1, 0x10, ...u14(3300), 0x48, 0x65, 0, 0]))
check('返せる項目がないチャンネルは field_mask = 0', electrical(0x1001, 2), msg(CHANNEL_ELECTRICAL, [3, 0, ...u14(0x1001), 2, 0]))
check('CHANNEL_ELECTRICAL の未対応機能', electrical(0x0200, 0), errorMsg(3, CHANNEL_ELECTRICAL, 0x0200, 0, UNSUPPORTED_FUNCTION_ID))
check('CHANNEL_ELECTRICAL の組がない', electrical(0x0500, 0), errorMsg(3, CHANNEL_ELECTRICAL, 0x0500, 0, BAD_PORT))
check('CHANNEL_ELECTRICAL の必須フィールドが足りない', d.send(msg(CHANNEL_ELECTRICAL, [3, 0, 1])), errorMsg(3, CHANNEL_ELECTRICAL, NONE, 0x7F, BAD_REQUEST))
check('問い合わせでは端子を操作しない', d.pinLog.length, 0)

// --- 機器情報と PORT_NAME -----------------------------------------------------
const ascii = r => String.fromCharCode(...r.slice(9, -1))
check('MODEL_ID', ascii(d.send(msg(0x01, u14(3)))), 'education.s-link.microbit-s-link')
check('DEVICE_ID', ascii(d.send(msg(0x02, u14(3)))), '12AB34CD')
check('FIRMWARE_VERSION', ascii(d.send(msg(0x03, u14(3)))), '0.2.4')
d.serialNumber = 0x89ABCDEF
check('DEVICE_ID（最上位ビットが 1 の番号）', ascii(d.send(msg(0x02, u14(3)))), '89ABCDEF')
const names = []
for (let p = 0; p < 8; p++) {
    const r = d.send(msg(PORT_NAME, [4, 0, p]))
    check(`PORT_NAME(${p}) のヘッダー`, r.slice(5, 10), [PORT_NAME, r.length - 8, 4, 0, p])
    const text = r.slice(10, -1)
    const bytes = []
    for (let i = 0; i < text.length; i += 2) bytes.push(text[i] | (text[i + 1] << 4))
    names.push(Buffer.from(bytes).toString('utf8'))
}
check('PORT_NAME の名前', names.join(','), 'P0,P1,P2,ボタンA,ボタンB,加速度,温度,明るさ')
check('存在しない port の PORT_NAME', d.send(msg(PORT_NAME, [4, 0, 8])), errorMsg(4, PORT_NAME, NONE, 8, BAD_PORT))

// --- READ --------------------------------------------------------------------
const readValue = (fid, port) => d.send(read(5, fid, port))
const readOk = (fid, port, value) => msg(READ, [...u14(5), ...u14(fid), port, ...value])
d.analog[1] = 1023
check('ANALOG_IN', readValue(0x0102, 1), readOk(0x0102, 1, [0x7F, 0x07, 0, 0]))
d.digital[0] = 1
d.pinLog.length = 0
check('DIGITAL_IN', readValue(0x0100, 0), readOk(0x0100, 0, [1]))
check('DIGITAL_IN はプルなしで読む', d.pinLog.join(', '), 'setPull P0 none, digitalRead P0')
d.pinLog.length = 0
check('DIGITAL_IN_PU', readValue(0x0101, 0), readOk(0x0101, 0, [1]))
check('DIGITAL_IN_PU はプルアップで読む', d.pinLog.join(', '), 'setPull P0 up, digitalRead P0')
d.buttons.B = true
check('BUTTON A（離している）', readValue(0x0500, 3), readOk(0x0500, 3, [0]))
check('BUTTON B（押している）', readValue(0x0500, 4), readOk(0x0500, 4, [1]))
d.accel = [1000, -1000, 0]
const accel = readValue(0x0403, 5)
check('ACCEL の長さ', accel.length, 13 + 12)
check('ACCEL の値（1 g = 9.807 m/s2）', [s28(accel.slice(12, 16)), s28(accel.slice(16, 20)), s28(accel.slice(20, 24))].join(','), '9807,-9807,0')
d.temperature = -5
check('TEMP（氷点下）', readValue(0x0304, 6), readOk(0x0304, 6, [0x7B, 0x7F, 0x7F, 0x7F]))
d.light = 255
check('ILLUM（概算 lx）', readValue(0x0300, 7), readOk(0x0300, 7, [1020 & 0x7F, 1020 >> 7, 0, 0]))
check('未対応の機能番号', readValue(0x0200, 0), errorMsg(5, READ, 0x0200, 0, UNSUPPORTED_FUNCTION_ID))
check('機能はあるが組がない', readValue(0x0500, 0), errorMsg(5, READ, 0x0500, 0, BAD_PORT))
check('port 0x7F', readValue(0x0102, 0x7F), errorMsg(5, READ, 0x0102, 0x7F, BAD_PORT))
check('出力機能への READ', readValue(0x1001, 0), errorMsg(5, READ, 0x1001, 0, BAD_REQUEST))

// --- WRITE / PORT_RELEASE と割り当て先の状態 ----------------------------------
d.pinLog.length = 0
check('SERVO 90 度', d.send(write(6, 0x1001, 0, u14(90))), ackMsg(6, WRITE, 0x1001, 0))
check('SERVO の駆動', d.pinLog.join(', '), 'servoWrite P0 90')
check('出力状態の READ は ROLE_CONFLICT', readValue(0x0102, 0), errorMsg(5, READ, 0x0102, 0, ROLE_CONFLICT))
check('ほかの端子は読める', readValue(0x0102, 1), readOk(0x0102, 1, [0x7F, 0x07, 0, 0]))
d.pinLog.length = 0
check('同じ割り当て先へ LEVEL 50 %', d.send(write(6, 0x1000, 0, u14(5000))), ackMsg(6, WRITE, 0x1000, 0))
check('LEVEL の駆動', d.pinLog.join(', '), 'analogWrite P0 512')
d.pinLog.length = 0
d.send(write(6, 0x1000, 0, u14(10000)))
d.send(write(6, 0x1000, 0, u14(0)))
check('LEVEL 100 % と 0 %', d.pinLog.join(', '), 'analogWrite P0 1023, analogWrite P0 0')
d.pinLog.length = 0
check('LEVEL の範囲外', d.send(write(6, 0x1000, 0, u14(10001))), errorMsg(6, WRITE, 0x1000, 0, BAD_REQUEST))
check('SERVO の範囲外', d.send(write(6, 0x1001, 0, u14(181))), errorMsg(6, WRITE, 0x1001, 0, BAD_REQUEST))
check('値の長さが違う', d.send(write(6, 0x1001, 0, [90, 0, 0])), errorMsg(6, WRITE, 0x1001, 0, BAD_REQUEST))
check('値がない', d.send(write(6, 0x1001, 0, [])), errorMsg(6, WRITE, 0x1001, 0, BAD_REQUEST))
check('入力機能への WRITE', d.send(write(6, 0x0102, 1, u14(1))), errorMsg(6, WRITE, 0x0102, 1, BAD_REQUEST))
check('未対応の機能番号への WRITE', d.send(write(6, 0x1004, 0, [0, 0, 0, 0])), errorMsg(6, WRITE, 0x1004, 0, UNSUPPORTED_FUNCTION_ID))
check('組がない WRITE', d.send(write(6, 0x1001, 3, u14(90))), errorMsg(6, WRITE, 0x1001, 3, BAD_PORT))
check('退けた WRITE では端子を動かさない', d.pinLog.length, 0)
check('退けた WRITE では状態を変えない', readValue(0x0102, 1), readOk(0x0102, 1, [0x7F, 0x07, 0, 0]))
d.pinLog.length = 0
check('PORT_RELEASE', d.send(msg(PORT_RELEASE, [7, 0, 0])), ackMsg(7, PORT_RELEASE, NONE, 0))
check('解放で高インピーダンスに戻す', d.pinLog.join(', '), 'setPull P0 none, digitalRead P0')
check('解放後は読める', readValue(0x0102, 0), readOk(0x0102, 0, [0, 0, 0, 0]))
check('解放状態の PORT_RELEASE も成功', (d.send(msg(PORT_RELEASE, [7, 0, 2])), d.send(msg(PORT_RELEASE, [7, 0, 2]))), ackMsg(7, PORT_RELEASE, NONE, 2))
check('内蔵センサーの PORT_RELEASE', d.send(msg(PORT_RELEASE, [7, 0, 5])), ackMsg(7, PORT_RELEASE, NONE, 5))
check('存在しない port の PORT_RELEASE', d.send(msg(PORT_RELEASE, [7, 0, 8])), errorMsg(7, PORT_RELEASE, NONE, 8, BAD_PORT))
check('入力状態から WRITE で出力へ', (readValue(0x0101, 2), d.send(write(6, 0x1000, 2, u14(10000)))), ackMsg(6, WRITE, 0x1000, 2))
check('出力後に入力へ戻すとプル設定をやり直す', (d.send(msg(PORT_RELEASE, [7, 0, 2])), d.pinLog.length = 0, readValue(0x0101, 2), d.pinLog.join(', ')), 'setPull P2 up, digitalRead P2')

// --- 通信途絶（箇条 8）--------------------------------------------------------
d = boot()
d.send(capability0)
d.send(write(1, 0x1001, 0, u14(45)))
d.send(write(1, 0x1000, 1, u14(10000)))
d.pinLog.length = 0
check('1.9 秒では出力を保つ', (d.idle(1900), d.pinLog.length), 0)
check('KEEPALIVE', d.send(msg(KEEPALIVE, u14(2))), msg(KEEPALIVE, u14(2)))
check('KEEPALIVE から 1.9 秒では出力を保つ', (d.idle(1900), d.pinLog.length), 0)
check('2 秒途絶えたら何も送らない', d.idle(100), [])
check('2 秒途絶えたら出力を解放', d.pinLog.join(', '), 'setPull P0 none, digitalRead P0, setPull P1 none, digitalRead P1')
check('解放後は入力に使える', d.send(read(3, 0x0102, 0)), msg(READ, [3, 0, ...u14(0x0102), 0, 0, 0, 0, 0]))
check('途絶後も CAPABILITY の読み直しは不要', d.send(write(4, 0x1001, 0, u14(45))), ackMsg(4, WRITE, 0x1001, 0))
d.pinLog.length = 0
for (let i = 0; i < 30; i++) { d.idle(100); d.send(fromHex('F0 00 40 08 02 00 03 01 00 F7')) }
check('形式が不正なメッセージでは監視時間を更新しない', d.pinLog.join(', '), 'setPull P0 none, digitalRead P0')
d.send(write(4, 0x1001, 0, u14(45)))
d.pinLog.length = 0
for (let i = 0; i < 30; i++) { d.idle(100); d.send(write(4, 0x1001, 0, u14(999))) }
check('値域違反のリクエストは監視時間を更新する', d.pinLog.length, 0)
for (let i = 0; i < 30; i++) { d.idle(100); d.send(msg(READ, [5, 0, ...u14(0x0102)])) }
check('必須フィールドが足りないリクエストも監視時間を更新する（箇条 8）', d.pinLog.length, 0)

// --- 規格のテストベクタ（tools/spec/test-vectors.json）-------------------------
// s-link-spec の test-vectors.json の複製。session の各ステップを、起動直後の機器に順に送る。
// ベクタは「例の機器」（TEMP が port 0、MOTOR が port 3 など）のやりとりで、micro:bit とは
// チャンネルの構成が違う。構成に左右されないステップは、応答がベクタとバイト列まで同じこと
// を確かめる。左右されるステップは、下の表に理由を書き、応答が 1 件で transaction_id が
// 合うことだけを確かめる。
const vectors = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'spec', 'test-vectors.json'), 'utf8'))
const DEVICE_SPECIFIC = {
    3: 'チャンネルの一覧が違う',
    4: 'TEMP は port 6 にある（port 0 は BAD_PORT）',
    5: 'ACCEL は port 5 にある（port 1 は BAD_PORT）',
    6: '端子の値が違う',
    7: 'TEMP は port 6 だけ。未接続のセンサーは無い（BAD_PORT）',
    10: 'MOTOR は無い（UNSUPPORTED_FUNCTION_ID）',
    11: 'MOTOR は無い（UNSUPPORTED_FUNCTION_ID）',
    12: 'MOTOR は無い（UNSUPPORTED_FUNCTION_ID）',
    15: 'PORT_NAME を実装している',
    17: 'デバイス ID が違う',
    18: 'TEMP は port 6 にある。下で、余分な byte のない READ と同じ応答かを確かめる',
}
d = boot()
check('テストベクタは 19 ステップ', vectors.session.exchanges.length, 19)
const vectorAnswers = {}
for (const x of vectors.session.exchanges) {
    const answer = d.send(fromHex(x.request.bytes))
    vectorAnswers[x.step] = answer
    if (DEVICE_SPECIFIC[x.step]) {
        const one = answer.length >= 10 && answer.indexOf(0xF7) == answer.length - 1
        check(`ベクタ step ${x.step}（${DEVICE_SPECIFIC[x.step]}）: 応答は 1 件で、番号が合う`,
            one ? answer[7] | (answer[8] << 7) : 'no single response', x.request.fields.transaction_id)
    } else {
        check(`ベクタ step ${x.step} ${x.name}`, answer, fromHex(x.response.bytes))
    }
}
// step 18（定義より長い READ）は、後ろの byte を読み飛ばす。step 4（同じ READ）と、番号のほかは同じ応答になる
check('ベクタ step 18: 余分な byte を読み飛ばす', vectorAnswers[18].map((b, i) => (i == 7 ? 0 : b)), vectorAnswers[4].map((b, i) => (i == 7 ? 0 : b)))
// この機器のチャンネルでも同じ: TEMP（port 6）の READ に 1 byte 足しても、値が返る
check('定義より長い READ（TEMP、port 6）', d.send(msg(READ, [...u14(20), ...u14(0x0304), 6, 0])), d.send(read(20, 0x0304, 6)))
check('定義より長い HELLO', d.send(msg(HELLO, [...u14(21), 0])), msg(HELLO, [...u14(21), 2, 1, 0]))
check('値が長い WRITE は BAD_REQUEST のまま', d.send(write(22, 0x1001, 0, [90, 0, 0])), errorMsg(22, WRITE, 0x1001, 0, BAD_REQUEST))

console.log(failures ? `\n${failures} / ${checks} 件が不一致` : `${checks} 件すべて一致`)
process.exit(failures ? 1 : 0)
