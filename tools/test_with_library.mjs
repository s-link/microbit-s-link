// ../s-link-2.0-js（ホスト側ライブラリ）を、模擬環境で動かした main.ts につないで確かめる。
//   node tools/test_with_library.mjs [ライブラリの場所]
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const { boot } = require('./firmware_sim.js')
const lib = path.resolve(process.argv[2] || path.join(import.meta.dirname, '../../s-link-2.0-js'))
const { SLink } = await import(pathToFileURL(path.join(lib, 'src/s-link.js')).href)

const dev = boot()
const input = { id: 'in', name: 'micro:bit S-LiNK', open: async () => {}, close: async () => {}, ondata: null }
const output = {
    id: 'out', name: 'micro:bit S-LiNK', open: async () => {}, close: async () => {},
    send: bytes => {
        const reply = dev.send(Array.from(bytes))
        if (reply.length) setTimeout(() => input.ondata && input.ondata(Uint8Array.from(reply)), 1)
    },
}
const slink = await SLink.open({ ports: { inputs: () => [input], outputs: () => [output], onchange: null }, statusPollMs: 0 })
const devices = await slink.discover()
if (devices.length != 1) { console.log('NG: 機器が見つからない'); process.exit(1) }
const device = devices[0]
console.log(`接続: model=${device.modelId} id=${device.deviceId} fw=${device.firmwareVersion}`)
for (const ch of device.channels) {
    let shown = ''
    if (ch.access === 'read' && ch.name !== 'DIGITAL_IN_PU') shown = JSON.stringify(await ch.read())
    console.log(`  ${String(ch.portName).padEnd(6)} ${ch.name.padEnd(14)} ${ch.placement.padEnd(8)} ${ch.status ?? ''} ${shown}`)
}
const servo = device.channels.find(c => c.name === 'SERVO' && c.port === 0)
const pu = device.channels.find(c => c.name === 'DIGITAL_IN_PU' && c.port === 1)
console.log('DIGITAL_IN_PU の電気特性:', JSON.stringify(await pu.electrical()))
await servo.write(90)
console.log('SERVO 90 度: OK  端子の操作 =', JSON.stringify(dev.pinLog.slice(-1)))
await device.release(0).catch(e => console.log('release:', e.message))
process.exit(0)
