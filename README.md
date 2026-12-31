# micro:bit S-LiNK 2.0

micro:bit を **S-LiNK 2.0 デバイス**にするファームウェアです。
これを入れた micro:bit は、USB でつなぐだけで、S-LiNK 2.0 に対応したアプリからボタン、加速度・温度・明るさのセンサー、端子 P0〜P2 を使えるようになります。

micro:bit には、プログラムを動かすメインのチップと、USB 接続を受け持つチップの 2 つが載っています。
S-LiNK 化では、この両方のファームウェアを書き換えます。
メイン側には MakeCode で作ったプログラムを入れ、S-LiNK 2.0 の命令に応じて端子やボタン、加速度・温度・明るさのセンサーを読み書きします。
USB 側は改造した DAPLink に入れ替え、パソコンから MIDI 機器「micro:bit S-LiNK」として見えるようにします。
2 つのチップの間はシリアル通信でつながっています。

> micro:bit V2.00 と V2.20 の実機で、入力（ボタン・センサー・端子）と出力（`LEVEL`、`SERVO`）を確かめています（Mac、Chromebook、iPad。[確認の状況](#確認の状況)）。
> V1.5 の実機でも、入力と出力を確かめています。V1.3 は、実機では確かめていません。
> いつでも[元に戻せます](#元に戻す)。

このプロジェクトは Micro:bit Educational Foundation と Arm の公認ではありません。
micro:bit は Micro:bit Educational Foundation の商標です。

## 対応する micro:bit

| micro:bit のバージョン | `DETAILS.TXT` の `HIC ID` | 対応 | 使うファイル（USB 側） |
|---|---|---|---|
| V2.00 | `9796990b` | ○ | `slink2-interface-kl27z-v0.1.2.hex` |
| V2.2x（V2.20、V2.21 など） | `6e052820` | ○ | `slink2-interface-nrf52820-v0.1.1.hex` |
| V1.5 | `97969901` | ○ | `slink2-interface-kl26z-v0.1.1.hex` |
| V1.3 | `97969901` | 実機では未確認（V1.5 と同じファイルを使う） | `slink2-interface-kl26z-v0.1.1.hex` |

バージョンは、次のどちらかで見分けます。

- micro:bit の裏面の印字（`V2.00`、`V2.21`、`V1.5` など）。
- micro:bit を USB でつなぐと現れる `MICROBIT` ドライブの `DETAILS.TXT` を開き、`HIC ID:` の行を見る。

## 書き込み

ファイルは [Releases](../../releases) の「Assets」からダウンロードします。USB 側、メイン側の順に、2 つを書き込みます。

**1. USB 側を書き込む**

1. micro:bit の USB ケーブルを抜きます。
2. 裏面の、USB の差し込み口の横にある RESET ボタンを押したまま、USB ケーブルをつなぎます。
3. パソコンに、いつもの `MICROBIT` の代わりに `MAINTENANCE` というドライブが現れたら、ボタンを離します。
4. 上の表で自分の micro:bit に合うファイルを、`MAINTENANCE` ドライブにドラッグします。
5. しばらくしてドライブが `MICROBIT` に変わったら成功です。

`MAINTENANCE` のまま変わらないときは、ファイルが機種に合っていない可能性があります。`DETAILS.TXT` の `HIC ID` を確かめ、手順 1 からやり直してください。

**2. メイン側を書き込む**

1. `slink2-target-v0.2.4.hex` を、`MICROBIT` ドライブにドラッグします（MakeCode のプログラムを入れるときと同じです）。
2. 書き込みが終わると、LED は何も光らないままになります。これで正常です。

USB 側は一度書き込めば、メイン側を新しい版にするときも書き直す必要はありません。

V1.5・V1.3 では、メイン側は v0.2.4 以降、USB 側は v0.1.1 以降を使ってください。それより前の版とは、2 つのチップの間の通信速度が違い、組みあわせると通信できません。

### S-LiNK 化しているあいだ、使えなくなるもの

USB 側を入れ替えても、`MICROBIT` ドライブへのドラッグでプログラムを入れることは今までどおりできます。
ただし、メイン側と USB 側の間のシリアル通信を S-LiNK のために使うので、ふつうのプログラムを入れても次のものは使えません。

- MakeCode の「シリアル通信」のブロックでパソコンへ送ったデータの表示（「デバイスのデータを表示」）
- micro:bit Python Editor のシリアル表示と REPL
- パソコンのシリアル端末との通信

ふつうの micro:bit として使うときは、USB 側も元に戻してください。
また、USB 側を入れ替えていても `DETAILS.TXT` には正規のものと同じ版（0259）が表示されます。micro:bit の公式のサポートに問い合わせる前には、必ず元に戻してください。

### 元に戻す

1. 「USB 側を書き込む」と同じ手順で `MAINTENANCE` ドライブを出し、正規のファームウェアをドラッグします。
   入手先: [micro:bit のファームウェア更新の案内](https://microbit.org/get-started/user-guide/firmware/)
2. `MICROBIT` ドライブに、MakeCode などで作ったふつうのプログラムを入れます。

RESET を押しながらつなぐと現れる `MAINTENANCE` は、ここで書き換えるファームウェアとは別の場所にあり、書き換わりません。
書き込みに失敗したり、違うファイルを入れたりしても、同じ手順でやり直せます。

## 使う

書き込んだ micro:bit を USB でつなぎ、S-LiNK 2.0 に対応したアプリから接続します。
micro:bit は、パソコンから `micro:bit S-LiNK` という名前の MIDI 機器として見えます。

### ブラウザーで確かめる

1. パソコンの Chrome か Edge で、確認用ページ <https://s-link.github.io/s-link-js/examples/> を開きます。
2. 「MIDI 機器に接続」を押します。MIDI 機器を使う許可を聞かれたら、許可します。
3. `education.s-link.microbit-s-link` という機器が現れ、ボタン・加速度・温度・明るさと P0〜P2 の値が表示されれば、動いています。

- micro:bit が手元になくても、「シミュレーターに接続」を押すとページの動きを試せます。
- iPad の Safari は、ブラウザーから MIDI 機器を使うしくみ（Web MIDI）に対応していないので、このページは使えません。Web MIDI に対応したブラウザー（Scrub）からは使えます。
- 学校のネットワークでは、フィルタリングでこのページ（github.io）が開けないことがあります。
- 確かめたのは macOS、Windows、Chromebook、iPad（Scrub）です。

### コマンドで確かめる（macOS）

同梱の道具でも確かめられます（追加のライブラリは不要です）。

```sh
python3 tools/slink2_probe.py                   # 接続して全入力を 1 回読む
python3 tools/slink2_probe.py --watch 10        # 10 秒間、読み続ける
python3 tools/slink2_probe.py --servo 0 90      # P0 のサーボを 90 度にして 3 秒後に解放
python3 tools/slink2_probe.py --timeout-test 0  # 送信を止め、2 秒後に P0 が解放されるか確かめる
```

サーボモーターは、micro:bit の 3V 端子からではなく、別の電源から給電してください。3V 端子につなぐと電圧が下がり、micro:bit がリセットされることがあります。

## 確認の状況

| 項目 | 状況 |
|---|---|
| 模擬環境での応答（136 件）、ホスト側ライブラリとの結合 | 確認済み |
| V2.00 と V2.20 の実機で、接続と、ボタン・センサー・端子の入力の読み取り | 確認済み |
| V2.00 と V2.20 の実機で、P0〜P2 の出力（`LEVEL`、`SERVO`） | 確認済み（サーボは電源を別に取る） |
| V2.00 と V2.20 の実機で、命令が 2 秒途絶えたときの出力の自動解放 | 確認済み |
| V2.00 と V2.20 の実機で、パソコンのスリープから復帰したあとの通信 | 確認済み |
| Chromebook、iPad（ブラウザーは Scrub）からの接続 | 確認済み（V2.00、V2.20、V1.5） |
| V1.5 の実機で、接続と、ボタン・センサー・端子の入力の読み取り | 確認済み（macOS。確認用ページと、同梱の道具から） |
| V1.5 の実機で、全入力を 0.5 秒ごとに読みつづけたときのエラー | 同梱の道具で 2 分・3346 回読んで 0 件。確認用ページでも、値のエラーが出ないことを確認 |
| V1.5 の実機で、P0〜P2 の出力（`LEVEL`、`SERVO`） | 確認済み |
| V1.5 の実機で、命令が 2 秒途絶えたときの出力の自動解放 | 確認済み |
| V1.5 の実機で、パソコンのスリープから復帰したあとの通信 | 確認済み |
| V1.3 の実機 | 未確認 |
| 明るさ（`ILLUM`）の値 | 概算。micro:bit の光センサーは値のばらつきが大きく、照度計での校正はしていない |
| Windows からの接続 | 確認済み |

実機で確かめた版は、V2.00 と V2.20 がメイン側 v0.2.2（2026-12-31。USB 側は V2.00 が v0.1.2、V2.20 が v0.1.1）、V1.5 がメイン側 v0.2.4 と USB 側 v0.1.1 です（2027-01-01）。
メイン側 v0.2.4 は、V2.00 と V2.20 の実機でも動くことを確かめています（2027-01-01。v0.2.2 からの変更は、V1 向けのものです）。

---

ここから下は、S-LiNK 2.0 のアプリを作る人と、このファームウェアを変更する人向けです。

準拠する規格: [s-link-spec](https://github.com/s-link/s-link-spec) の規格書・機能表 版 0.6（DRAFT、`version_minor` 2）。
版 0.3 以前のホストとは通信できません（コマンド番号とチャンネルディスクリプターの形式が違います）。

以下では、メイン側のチップを「ターゲット」、USB 側のチップを「インターフェース」、それぞれのファームウェアを「ターゲット FW」「インターフェース FW」と呼びます。

## 対応するチャンネル

| port | 名前 | 入力機能 | 出力機能 | 区分 | 利用状況 |
|---|---|---|---|---|---|
| 0 / 1 / 2 | P0 / P1 / P2 | `ANALOG_IN`、`DIGITAL_IN`、`DIGITAL_IN_PU` | `LEVEL`、`SERVO` | 外付け | 不明（何をつないだかを micro:bit からは見分けられない、という意味） |
| 3 / 4 | ボタンA / ボタンB | `BUTTON` | — | 内蔵 | 利用可 |
| 5 | 加速度 | `ACCEL` | — | 内蔵 | 利用可 |
| 6 | 温度 | `TEMP` | — | 内蔵 | 利用可 |
| 7 | 明るさ | `ILLUM` | — | 内蔵 | 利用可 |

| 機能 | `exponent` | 値 |
|---|---|---|
| `ANALOG_IN` | 0 | 10 bit の A/D 値。基準電圧は 3300 mV と宣言 |
| `DIGITAL_IN_PU` | 0 | 内蔵プルアップで読む。`CHANNEL_ELECTRICAL` に 3300 mV / 13 kΩ を返す（データシートの代表値） |
| `LEVEL` | −2 | 0〜100 % の PWM |
| `SERVO` | 0 | 0〜180 度、1 度単位 |
| `ACCEL` | −3 | 内蔵加速度センサーの値を m/s² に換算 |
| `TEMP` | 0 | 内蔵温度（CPU の温度、1 ℃ 単位） |
| `ILLUM` | 0 | LED の光センサー（0〜255）に係数 4 を掛けた**概算値**。lx での校正はしていない |

`ILLUM` の係数は `main.ts` の `ILLUM_LX_PER_LEVEL` です。照度計と比べて合わせてください。

## 実装しているコマンド

`HELLO`、`MODEL_ID`、`DEVICE_ID`、`FIRMWARE_VERSION`、`CAPABILITY`、`CHANNEL_STATUS`、`CHANNEL_ELECTRICAL`、
`PORT_NAME`、`KEEPALIVE`、`READ`、`WRITE`、`PORT_RELEASE` と、応答の `ACK`、`ERROR`。

- `MODEL_ID` は `education.s-link.microbit-s-link`、`DEVICE_ID` は micro:bit のシリアル番号（16 進 8 桁）です。
- 状態変化通知（`INPUT_SUBSCRIBE` など）は未実装で、`ERROR(UNSUPPORTED_COMMAND)` を返します。ボタンは `READ` で読みます。
- チャンネル一覧は固定なので、`CHANNEL_STATUS` の `capability_revision` は常に 0 です。
- `CHANNEL_ELECTRICAL` が値を返すのは `DIGITAL_IN_PU` の開放時電圧と等価抵抗だけで、ほかは `field_mask = 0` です。
- リクエストが 2 秒途絶えると、出力中の端子を解放します。
- 磁気センサー（`MAG`）は宣言していません。MakeCode では磁気の読み出しがコンパスの較正（画面を使う操作）を始めることがあり、応答期限を守れなくなるためです。

## 構成

```
ターゲット ──UART──> インターフェース ──USB-MIDI──> ホスト
 S-LiNK 2.0 のリクエストに応答    MIDI のバイト列を USB-MIDI に詰め替えるだけ
```

| micro:bit | ターゲット | インターフェース | UART の速度 |
|---|---|---|---|
| V2.00 | nRF52833 | KL27Z | 115200 bps |
| V2.2x | nRF52833 | nRF52820 | 115200 bps |
| V1.3、V1.5 | nRF51822 | KL26Z | 38400 bps |

V1 のターゲット FW は、V2 と次の点が違います（`main.ts` と `pxt.json`）。

- UART は 38400 bps です。V1 では、LED の表示の割りこみが受信の割りこみを待たせる時間が長く、115200 bps では受信があふれてリクエストが壊れることがありました（V1.5 で、全入力を 0.5 秒ごとに読んで 0.3〜0.6 %）。
- Bluetooth を止めています。有効のままだと、起動した直後にメモリー不足（エラー 020）で止まります。
- `serial.redirectToUSB()` を呼びません。呼ぶと、ホストが送信している最中に起動したとき、リセットするまで受信できなくなることがありました。

| フォルダ | 内容 |
|---|---|
| `target_firmware/` | ターゲット FW（MakeCode）。S-LiNK 2.0 の処理はすべて `main.ts` にある |
| `DAPLink/` | インターフェース FW。[DAPLink](https://github.com/ARMmbed/DAPLink) に USB-MIDI クラスと UART ブリッジを追加したもの |
| `tools/` | テストと実機確認の道具 |

### DAPLink に加えた変更

元にしたのは Arm の DAPLink 0259（Apache-2.0）です。変更・追加したファイルは次のとおりで、それぞれの先頭に改変の表示を入れています。

| ファイル | 種別 | 内容 |
|---|---|---|
| `source/usb/usbd_midi.h`、`source/usb/midi/usbd_midi.c` | 追加 | USB-MIDI クラスと、MIDI のバイト列 ⇄ USB-MIDI パケットの変換 |
| `source/usb/usb_lib.c` | 変更 | MIDI のディスクリプターとエンドポイントの振り分け、USB のバスリセット時の MIDI の初期化 |
| `source/hic_hal/freescale/kl27z/usb_config.c`<br>`source/hic_hal/nordic/nrf52820/usb_config.c` | 変更 | MIDI のインターフェースとエンドポイントの定義、MIDI ポート名 |
| `source/board/microbitv2/midi_bridge.h`<br>`source/board/microbitv2/kl27z/midi_bridge.c`<br>`source/board/microbitv2/nrf52820/midi_bridge.c` | 追加 | ターゲットの UART ⇄ USB-MIDI の橋渡し |
| `source/board/microbitv2/microbitv2.c` | 変更 | 橋渡しの処理を周期的に呼ぶ |
| `source/hic_hal/uart.h`<br>`source/daplink/usb2uart/usbd_user_cdc_acm.c`<br>`source/daplink/cmsis-dap/DAP_vendor.c` | 変更 | UART の受信を MIDI の橋渡しが専有できるようにする（USB シリアルと WebUSB からの読み出しを止める） |
| `source/daplink/info.c` | 変更 | USB のシリアル番号の末尾に `SLK2` を付ける（OS が正規の micro:bit と別の機器として扱うように） |
| `records/usb/usb-midi.yaml` | 追加 | ビルドの定義 |
| `records/board/microbitv2.yaml`、`records/board/microbitv2_nrf52820.yaml`、`projects.yaml` | 変更 | `kl27z_microbit_if` と `nrf52820_microbit_if` に USB-MIDI を追加 |
| `source/hic_hal/freescale/kl26z/usb_config.c` | 変更 | micro:bit V1（KL26Z）用の、MIDI のインターフェースとエンドポイントの定義、MIDI ポート名 |
| `source/board/microbitv1/midi_bridge.h`<br>`source/board/microbitv1/midi_bridge.c` | 追加 | micro:bit V1 用の、ターゲットの UART ⇄ USB-MIDI の橋渡し（38400 bps） |
| `source/board/microbit.c` | 変更 | micro:bit V1 で橋渡しの処理を周期的に呼ぶ。V1 用と V2 用をまとめた hex（ユニバーサル hex）から、V1 用の部分を書き込めるようにする |
| `records/board/microbit.yaml`、`projects.yaml` | 変更 | `kl26z_microbit_if` に USB-MIDI を追加 |

## テスト

```sh
node tools/test_firmware.js
```

`main.ts` を模擬環境（`tools/firmware_sim.js`）で動かし、リクエストへの応答を規格書の記載と照合します（136 件）。
端子の電気的な動作と USB-MIDI の経路は対象外です。

```sh
node tools/test_with_library.mjs <s-link-js を置いたフォルダ>
```

ホスト側ライブラリ s-link-js を同じ模擬環境につなぎ、探索・一覧の取得・読み書きが通ることを確かめます。
フォルダを省くと、このリポジトリの隣の `s-link-js` を使います。

## ビルド

**ターゲット FW**（MakeCode のコマンドライン版。Node.js が必要）

```sh
cd target_firmware
npx makecode build        # → built/binary.hex（MakeCode の版は mkc.json で v9.1.3 に固定）
```

**インターフェース FW**

必要なもの:

- [xPack GNU Arm Embedded GCC](https://github.com/xpack-dev-tools/arm-none-eabi-gcc-xpack/releases) 10.3.1-2.3（DAPLink は GCC 10.3 を前提にしています）
- Python と、`DAPLink/requirements.txt` のパッケージ（`progen` が入ります）

```sh
cd DAPLink
python3 -m venv venv
venv/bin/pip install -r requirements.txt

BIN=<xPack GCC を展開したフォルダ>/bin/
export PATH="$PWD/venv/bin:$BIN:$PATH"
progen generate -t make_gcc_arm -p kl27z_microbit_if      # V2.2x は nrf52820_microbit_if、V1 は kl26z_microbit_if
cd projectfiles/make_gcc_arm/kl27z_microbit_if
make TOOLCHAIN_BINPATH="$BIN" -j8      # → build/kl27z_microbit_if_crc.hex
```

この手順は、まっさらな環境では通していません。次のところでつまずくことがあります。

- `requirements.txt` には書き込みやテスト用のパッケージも入っていて、新しい Python では入らないものがあります。ビルドに要るのは `project_generator`、`pyyaml`、`intelhex` です。
- ビルドの前に動くスクリプトが `git describe` で版の情報を作ります。zip で取得したフォルダではなく、`git clone` したフォルダでビルドします。

- `progen` が `pkg_resources` を見つけられない → `venv/bin/pip install setuptools` を追加します。
- ビルドの前後に動くスクリプトが `python` というコマンドを呼ぶ → `PATH` の中に、venv の Python を呼ぶ `python` を用意します。

## ライセンス

[Apache License 2.0](LICENSE)。

`DAPLink/` は Arm Limited ほかによる [DAPLink](https://github.com/ARMmbed/DAPLink)（Apache-2.0）に上記の変更を加えたものです。
各ファイルの著作権表示は元のままにしています。
