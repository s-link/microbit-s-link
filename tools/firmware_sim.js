#!/usr/bin/env node
/**
 * target_firmware/main.ts を実機なしで動かす模擬環境。
 *
 * main.ts を JavaScript に変換し、MakeCode の API(pins / serial / input など)を
 * 模擬した環境で実行する。boot() が返すオブジェクトの send() にリクエストのバイト列を
 * 渡すと、ファームウェアが serial に書いたバイト列が返る。
 *
 * 単体で起動すると、標準入力の 1 行(16 進数のバイト列)を受信データとして与え、
 * 送信データを 1 行で標準出力に返す。行頭が "idle <ms>" なら時刻だけ進める。
 *
 * TypeScript が必要。require('typescript') で見つからなければ ~/.npm/_npx を探す。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const vm = require('vm')

function loadTypeScript() {
    try { return require('typescript') } catch (e) { /* 下で探す */ }
    const npx = path.join(os.homedir(), '.npm', '_npx')
    for (const d of fs.existsSync(npx) ? fs.readdirSync(npx) : []) {
        const p = path.join(npx, d, 'node_modules', 'typescript')
        if (fs.existsSync(p)) return require(p)
    }
    throw new Error('typescript が見つかりません（npm install typescript）')
}

const ts = loadTypeScript()
const source = fs.readFileSync(path.join(__dirname, '..', 'target_firmware', 'main.ts'), 'utf8')
const js = ts.transpileModule(source, { compilerOptions: { target: 'ES2019' } }).outputText

// --- MakeCode API の模擬 -----------------------------------------------------
function makeBuffer(bytes) {
    const a = Uint8Array.from(bytes)
    return { length: a.length, getUint8: i => a[i], setUint8: (i, v) => { a[i] = v }, bytes: a }
}

function boot() {
    const dev = {
        now: 0, tx: [], rx: [], pinLog: [],
        analog: [0, 0, 0], digital: [0, 0, 0],
        buttons: { A: false, B: false }, accel: [0, 0, -1000], temperature: 25, light: 100, serialNumber: 0x12AB34CD,
    }
    const ctx = {
        Math: Object.assign(Object.create(Math), { idiv: (a, b) => Math.trunc(a / b) }),
        hex: strings => makeBuffer(strings[0].match(/../g).map(h => parseInt(h, 16))),
        AnalogPin: { P0: 0, P1: 1, P2: 2 }, DigitalPin: { P0: 0, P1: 1, P2: 2 },
        Button: { A: 'A', B: 'B' }, Dimension: { X: 0, Y: 1, Z: 2 },
        PinPullMode: { PullUp: 'up', PullNone: 'none' }, BaudRate: { BaudRate115200: 115200, BaudRate38400: 38400 },
        pins: {
            createBuffer: n => makeBuffer(new Array(n).fill(0)),
            analogReadPin: p => { dev.pinLog.push(`analogRead P${p}`); return dev.analog[p] },
            digitalReadPin: p => { dev.pinLog.push(`digitalRead P${p}`); return dev.digital[p] },
            setPull: (p, m) => dev.pinLog.push(`setPull P${p} ${m}`),
            analogWritePin: (p, v) => dev.pinLog.push(`analogWrite P${p} ${v}`),
            servoWritePin: (p, v) => dev.pinLog.push(`servoWrite P${p} ${v}`),
        },
        serial: {
            setBaudRate() {}, redirectToUSB() {}, setRxBufferSize() {}, setTxBufferSize() {},
            readBuffer: () => makeBuffer(dev.rx.splice(0)),
            writeBuffer: b => dev.tx.push(...b.bytes),
        },
        input: {
            runningTime: () => dev.now,
            buttonIsPressed: b => dev.buttons[b],
            acceleration: d => dev.accel[d],
            temperature: () => dev.temperature,
            lightLevel: () => dev.light,
        },
        control: { inBackground() {}, deviceSerialNumber: () => dev.serialNumber | 0, hardwareVersion: () => "2.0" },
        basic: { clearScreen() {}, pause() {} },
        led: { enable() {} },
    }
    vm.createContext(ctx)
    vm.runInContext(js, ctx)
    // リクエストを送り、返ってきたバイト列を返す
    dev.send = bytes => {
        dev.rx.push(...bytes)
        vm.runInContext('poll()', ctx)
        return dev.tx.splice(0)
    }
    dev.idle = ms => { dev.now += ms; return dev.send([]) }
    return dev
}

module.exports = { boot }

if (require.main === module) {
    const dev = boot()
    const toHex = bytes => bytes.map(b => b.toString(16).padStart(2, '0')).join(' ')
    require('readline').createInterface({ input: process.stdin }).on('line', line => {
        const idle = line.match(/^idle (\d+)/)
        const out = idle ? dev.idle(Number(idle[1])) : dev.send(line.trim() ? line.trim().split(/\s+/).map(h => parseInt(h, 16)) : [])
        process.stdout.write(toHex(out) + '\n')
    })
}
