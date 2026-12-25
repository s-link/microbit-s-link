/**
 * @file    midi_bridge.c
 * @brief   Target(nRF52833) UART <-> USB-MIDI bridge (nRF52820 interface)
 *
 * The interface chip's single UART link to the target is reused to carry the
 * MIDI byte stream (S-LiNK 2.0 SysEx messages):
 *   host  -> device : decoded MIDI bytes  -> uart_write_data()  (to target)
 *   device -> host  : uart_read_data()    -> USB-MIDI packets    (to host)
 *
 * NOTE: the UART is shared with the CDC serial path.
 * In MIDI mode this bridge is the intended UART consumer; running the CDC
 * console simultaneously requires a framing/mux layer not implemented here.
 *
 * Copyright (c) 2026 S-LiNK Consortium
 * SPDX-License-Identifier: Apache-2.0
 */

#include <stdint.h>

#include "midi_bridge.h"
#include "uart.h"
#include "usbd_midi.h"

/* Baud for the target(nRF52833) link. Must match the target FW's
 * serial.setBaudRate() — see target_firmware/main.ts (115200). */
#define MIDI_BRIDGE_BAUD   115200u

/* The UART baud is normally configured only when a CDC host sets the line
 * coding (usbd_user_cdc_acm.c). In MIDI-only operation no CDC connection
 * exists, so the UART would never get a baud rate and the target link would
 * be dead. Ensure it here. uart_set_configuration() no-ops when the baud is
 * already set, so calling it every tick is cheap and self-heals if the UART
 * is re-initialised (e.g. by a power event, which resets cur_baud to 0). */
static void midi_bridge_ensure_uart(void)
{
    UART_Configuration cfg;
    cfg.Baudrate    = MIDI_BRIDGE_BAUD;
    cfg.DataBits    = UART_DATA_BITS_8;
    cfg.Parity      = UART_PARITY_NONE;
    cfg.StopBits    = UART_STOP_BITS_1;
    cfg.FlowControl = UART_FLOW_CONTROL_NONE;
    uart_set_configuration(&cfg);
}

/* This bridge is the sole intended reader of the target UART on this board.
 *
 * Overrides the weak default in usbd_user_cdc_acm.c. Without it, cdc_process_event()
 * drains the RX ring while its USB buffer has room -- which it always does right
 * after enumeration, with or without a CDC host attached -- and ID_DAP_UART_Read
 * (MakeCode's WebUSB serial console) drains it too. Measured on hardware: the
 * first ~56 bytes the target sent were swallowed before MIDI saw anything, which
 * is more than a whole connect handshake, so every connection
 * attempt timed out. Transmit stays shared; only reads become exclusive.
 */
uint8_t uart_reader_is_exclusive(void)
{
    return 1;
}

/* host -> target: forward the decoded MIDI byte stream to the target. */
void usbd_midi_on_receive(const uint8_t *data, uint32_t len)
{
    if (len) {
        midi_bridge_ensure_uart();
        uart_write_data((uint8_t *)data, (uint16_t)len);
    }
}

/* target -> host: drain the UART and packetize into USB-MIDI. */
void midi_bridge_process(void)
{
    uint8_t buf[64];
    int32_t n;

    midi_bridge_ensure_uart();

    do {
        n = uart_read_data(buf, (uint16_t)sizeof(buf));
        if (n > 0) {
            usbd_midi_send_stream(buf, (uint32_t)n);
        }
    } while (n == (int32_t)sizeof(buf));   /* keep draining while full */
}
