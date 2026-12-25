/**
 * @file    midi_bridge.c
 * @brief   Target UART <-> USB-MIDI bridge (KL27Z interface)
 *
 * KL27Z (micro:bit V2.00) variant of the bridge. Same data path as
 * the nRF52820 version; only the UART set-up check differs (see below):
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
#include "IO_Config.h"
#include "fsl_clock.h"
#include "uart.h"
#include "usbd_midi.h"

/* Baud for the target link. Must match the target FW's serial.setBaudRate()
 * — see target_firmware/main.ts (115200). */
#define MIDI_BRIDGE_BAUD   115200u

/* The UART baud is normally configured only when a CDC host sets the line
 * coding (usbd_user_cdc_acm.c). In MIDI-only operation no CDC connection
 * exists, so the UART would never get a baud rate and the target link would
 * be dead. Ensure it here.
 *
 * Unlike the nRF52820 driver, the KL27Z uart_set_configuration() does NOT
 * no-op when the settings are unchanged: every call disables the LPUART and
 * clears both ring buffers. Calling it on every tick therefore discarded all
 * target data before it could be read. So look at the LPUART registers and
 * reconfigure only when the baud divisor or the enable bits are not what the
 * bridge needs (after uart_initialize(), or after a CDC host changed the line
 * coding). The registers must not be touched while the LPUART clock is gated
 * (uart_uninitialize() during power-down). */
static void midi_bridge_ensure_uart(void)
{
    const uint32_t sbr = SystemCoreClock / (16u * MIDI_BRIDGE_BAUD);
    const uint32_t on  = LPUART_CTRL_RE_MASK | LPUART_CTRL_TE_MASK | LPUART_CTRL_RIE_MASK;
    UART_Configuration cfg;

    if (!(SIM->SCGC5 & SIM_SCGC5_LPUART1_MASK)) {
        return;
    }
    if (((UART->BAUD & LPUART_BAUD_SBR_MASK) == sbr) && ((UART->CTRL & on) == on)) {
        return;
    }
    cfg.Baudrate    = MIDI_BRIDGE_BAUD;
    cfg.DataBits    = UART_DATA_BITS_8;
    cfg.Parity      = UART_PARITY_NONE;
    cfg.StopBits    = UART_STOP_BITS_1;
    cfg.FlowControl = UART_FLOW_CONTROL_NONE;
    uart_set_configuration(&cfg);
}

/* This bridge is the sole intended reader of the target UART on this board.
 * See the nrf52820 copy for the measurement this is based on: the CDC path and
 * ID_DAP_UART_Read otherwise swallow the first bufferful of the target's output,
 * which is larger than a whole connect handshake. */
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
