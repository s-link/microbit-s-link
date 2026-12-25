/**
 * @file    usbd_midi.h
 * @brief   USB-MIDI (Audio class / MIDIStreaming) device class for DAPLink
 *
 * Adds a USB-MIDI 1.0 interface so the micro:bit v2 interface chip (nRF52820)
 * can present itself as a MIDI device and carry a MIDI byte stream
 * (S-LiNK 2.0 SysEx messages).
 *
 * Copyright (c) 2026 S-LiNK Consortium
 * SPDX-License-Identifier: Apache-2.0
 */

#ifndef __USBD_MIDI_H__
#define __USBD_MIDI_H__

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Endpoint numbers / sizes are defined in usb_config.c and exported as consts
 * from usb_lib.c (mirrors the BULK class convention). */
extern const uint8_t  usbd_midi_ep_bulkin;
extern const uint8_t  usbd_midi_ep_bulkout;
extern const uint16_t usbd_midi_maxpacketsize[2];
extern const uint16_t USBD_MIDI_BulkBufSize;
extern uint8_t        USBD_MIDI_BulkInBuf[];
extern uint8_t        USBD_MIDI_BulkOutBuf[];
extern uint8_t        usbd_midi_if_num;     /* AudioControl interface number   */
extern uint8_t        usbd_midi_ms_if_num;  /* MIDIStreaming interface number  */

/* Class lifecycle / endpoint event callbacks (wired into the core dispatch). */
void usbd_midi_init(void);
void USBD_MIDI_Reset_Event(void);
void USBD_MIDI_EP_BULKIN_Event(uint32_t event);
void USBD_MIDI_EP_BULKOUT_Event(uint32_t event);
void USBD_MIDI_EP_BULK_Event(uint32_t event);

/*--------------------------------------------------------------------------*
 *  Application-facing API (used by the board UART<->MIDI bridge)
 *--------------------------------------------------------------------------*/

/**
 * Queue a raw MIDI byte stream for transmission to the
 * host. The bytes are packetized into 4-byte USB-MIDI event packets
 * (handles 1/2/3-byte channel messages and SysEx) and sent on the bulk IN EP.
 *
 * @param data  raw MIDI byte stream (status + data bytes, may span SysEx)
 * @param len   number of bytes
 * @return number of bytes accepted into the TX buffer
 */
uint32_t usbd_midi_send_stream(const uint8_t *data, uint32_t len);

/**
 * Weak hook invoked when a decoded MIDI byte stream is received from the host
 * (bulk OUT). Default implementation is empty; the board bridge overrides this
 * to forward the bytes to the target (nRF52833) over UART.
 *
 * @param data  decoded raw MIDI byte stream
 * @param len   number of bytes
 */
void usbd_midi_on_receive(const uint8_t *data, uint32_t len);

#ifdef __cplusplus
}
#endif

#endif /* __USBD_MIDI_H__ */
