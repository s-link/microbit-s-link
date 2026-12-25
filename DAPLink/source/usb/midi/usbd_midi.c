/**
 * @file    usbd_midi.c
 * @brief   USB-MIDI 1.0 class handler + MIDI byte stream packetizer
 *
 * Mirrors the structure of usbd_bulk.c. Receives 4-byte USB-MIDI event packets
 * on the bulk OUT endpoint, decodes them to a raw MIDI byte stream and hands
 * them to the board bridge; conversely packetizes an outgoing MIDI byte stream
 * (incl. SysEx) into USB-MIDI event packets on the bulk IN endpoint.
 *
 * Copyright (c) 2026 S-LiNK Consortium
 * SPDX-License-Identifier: Apache-2.0
 */

#include <string.h>

#include "rl_usb.h"
#include "usb_for_lib.h"
#include "usbd_midi.h"
#include "util.h"
#include "compiler.h"   /* __WEAK */

/* Local decode scratch: a bulk OUT transfer is at most the bulk buffer size
 * (64); each 4-byte USB-MIDI event packet yields <=3 raw bytes, so 64 bytes is
 * always sufficient. Defined locally because USBD_MIDI_MAX_PACKET (a usb_config
 * macro) is not visible in this translation unit. */
#define MIDI_DECODE_BUF_SIZE   64u

/*--------------------------------------------------------------------------*
 *  Outgoing (device -> host) ring buffer of raw MIDI bytes
 *--------------------------------------------------------------------------*/
#define MIDI_TX_RING_SIZE   256u    /* power of two */
#define MIDI_TX_RING_MASK   (MIDI_TX_RING_SIZE - 1u)

static volatile uint8_t  tx_ring[MIDI_TX_RING_SIZE];
static volatile uint32_t tx_head;       /* producer (send_stream)  */
static volatile uint32_t tx_tail;       /* consumer (BULKIN event) */
static volatile uint8_t  tx_idle;       /* 1 = IN endpoint idle     */

/* Reassembly buffer for a host->device SysEx that spans multiple packets is
 * not needed: decoding a packet always yields complete byte runs. */

/*==========================================================================*
 *  USB-MIDI event-packet encoding helpers
 *
 *  A USB-MIDI event packet is 4 bytes:
 *    [0] = (CN << 4) | CIN     CN = cable number (0), CIN = code index number
 *    [1..3] = MIDI bytes (unused bytes = 0)
 *
 *  We use cable 0. CIN is derived from the MIDI status / SysEx state.
 *==========================================================================*/

/* Number of valid MIDI bytes carried by a given Code Index Number. */
static uint8_t cin_len(uint8_t cin)
{
    switch (cin) {
        case 0x5: case 0xF: return 1;            /* 1-byte / SysEx end (1)   */
        case 0x2: case 0x6: case 0xC: case 0xD: return 2;
        default:            return 3;            /* 3-byte msgs, SysEx runs  */
    }
}

/*--------------------------------------------------------------------------*
 *  Stream -> packet encoder state (device -> host)
 *
 *  Parses a raw MIDI byte stream and emits 4-byte packets. Maintains running
 *  state across calls so SysEx and running data split over buffers work.
 *--------------------------------------------------------------------------*/
static struct {
    uint8_t  buf[3];     /* pending MIDI bytes for the current message */
    uint8_t  have;       /* count in buf                              */
    uint8_t  need;       /* total expected for current channel msg    */
    uint8_t  run_status;  /* current channel status */     /* current channel status (for need calc)    */
    uint8_t  in_sysex;   /* inside a 0xF0..0xF7 block                 */
} enc;

/* Expected total length of a channel/system voice message by status byte. */
static uint8_t msg_len(uint8_t status)
{
    switch (status & 0xF0) {
        case 0x80: case 0x90: case 0xA0:
        case 0xB0: case 0xE0: return 3;          /* note/poly/cc/pitch  */
        case 0xC0: case 0xD0: return 2;          /* prog/chanpress      */
        case 0xF0:
            switch (status) {
                case 0xF1: case 0xF3: return 2;  /* MTC / song select   */
                case 0xF2:            return 3;  /* song position       */
                default:              return 1;  /* F6,F8,FA.. realtime */
            }
        default: return 0;                       /* data byte / invalid */
    }
}

/* Emit one 4-byte packet into the TX ring. Returns 1 if written. */
static uint8_t ring_put_packet(uint8_t cin, uint8_t b0, uint8_t b1, uint8_t b2)
{
    /* tx_head/tx_tail are free-running; (head - tail) is the byte count held. */
    if ((tx_head - tx_tail) > (MIDI_TX_RING_SIZE - 4u)) {
        return 0;   /* not enough room for a 4-byte packet -> drop */
    }
    tx_ring[tx_head & MIDI_TX_RING_MASK] = (uint8_t)((0u << 4) | cin); tx_head++;
    tx_ring[tx_head & MIDI_TX_RING_MASK] = b0; tx_head++;
    tx_ring[tx_head & MIDI_TX_RING_MASK] = b1; tx_head++;
    tx_ring[tx_head & MIDI_TX_RING_MASK] = b2; tx_head++;
    return 1;
}

/* Feed one raw MIDI byte through the encoder, emitting packets as completed. */
static void enc_byte(uint8_t b)
{
    if (b == 0xF0) {                 /* SysEx start */
        enc.in_sysex = 1;
        enc.have = 0;
        enc.buf[enc.have++] = b;
        return;
    }

    if (enc.in_sysex) {
        enc.buf[enc.have++] = b;
        if (b == 0xF7) {             /* SysEx end -> flush remainder */
            switch (enc.have) {
                case 1: ring_put_packet(0x5, enc.buf[0], 0, 0); break;
                case 2: ring_put_packet(0x6, enc.buf[0], enc.buf[1], 0); break;
                default:ring_put_packet(0x7, enc.buf[0], enc.buf[1], enc.buf[2]); break;
            }
            enc.in_sysex = 0; enc.have = 0;
        } else if (enc.have == 3) {  /* SysEx continues (CIN 0x4) */
            ring_put_packet(0x4, enc.buf[0], enc.buf[1], enc.buf[2]);
            enc.have = 0;
        }
        return;
    }

    if (b & 0x80) {                  /* status byte (non-SysEx) */
        if ((b & 0xF8) == 0xF8) {    /* realtime: single-byte, no running state */
            ring_put_packet(0xF, b, 0, 0);
            return;
        }
        enc.run_status = b;
        enc.need   = msg_len(b);
        enc.buf[0] = b;
        enc.have   = 1;
    } else {                          /* data byte */
        if (enc.have == 0) return;    /* orphan data (no running status) */
        enc.buf[enc.have++] = b;
    }

    if (enc.need && enc.have >= enc.need) {
        uint8_t cin = (enc.run_status & 0xF0) >> 4;     /* CIN = high nibble for voice msgs */
        if ((enc.run_status & 0xF0) == 0xF0) {
            /* system common: map by length */
            cin = (enc.need == 3) ? 0x3 : (enc.need == 2) ? 0x2 : 0x5;
        }
        ring_put_packet(cin, enc.buf[0],
                        enc.need > 1 ? enc.buf[1] : 0,
                        enc.need > 2 ? enc.buf[2] : 0);
        if ((enc.run_status >= 0x80) && (enc.run_status < 0xF0)) {
            enc.buf[0] = enc.run_status;  /* re-arm channel-voice running status */
            enc.have   = 1;
        } else {
            enc.have = 0; enc.need = 0; enc.run_status = 0;  /* no running status */
        }
    }
}

/*==========================================================================*
 *  Public API
 *==========================================================================*/
uint32_t usbd_midi_send_stream(const uint8_t *data, uint32_t len)
{
    uint32_t i;
    for (i = 0; i < len; i++) {
        enc_byte(data[i]);
    }
    /* Kick the IN endpoint if idle. */
    if (tx_idle) {
        tx_idle = 0;
        USBD_MIDI_EP_BULKIN_Event(0);
    }
    return len;
}

__WEAK void usbd_midi_on_receive(const uint8_t *data, uint32_t len)
{
    (void)data; (void)len;   /* overridden by board bridge */
}

/*==========================================================================*
 *  Class lifecycle
 *==========================================================================*/
void usbd_midi_init(void)
{
    tx_head = tx_tail = 0;
    tx_idle = 1;
    memset(&enc, 0, sizeof(enc));
}

/* USB bus reset (re-enumeration, host resume). An IN transfer that was in
 * flight never completes, so its completion event would never set tx_idle
 * again and the device -> host path would stay stalled until power-cycle.
 * Drop whatever is queued and start from the idle state. */
void USBD_MIDI_Reset_Event(void)
{
    usbd_midi_init();
}

/*--------------------------------------------------------------------------*
 *  Bulk IN: drain the TX ring into a single USB transfer.
 *--------------------------------------------------------------------------*/
void USBD_MIDI_EP_BULKIN_Event(uint32_t event)
{
    uint32_t maxp = usbd_midi_maxpacketsize[USBD_HighSpeed];
    uint32_t n = 0;
    (void)event;

    while ((tx_head - tx_tail) >= 4u && (n + 4u) <= maxp) {
        USBD_MIDI_BulkInBuf[n++] = tx_ring[tx_tail & MIDI_TX_RING_MASK]; tx_tail++;
        USBD_MIDI_BulkInBuf[n++] = tx_ring[tx_tail & MIDI_TX_RING_MASK]; tx_tail++;
        USBD_MIDI_BulkInBuf[n++] = tx_ring[tx_tail & MIDI_TX_RING_MASK]; tx_tail++;
        USBD_MIDI_BulkInBuf[n++] = tx_ring[tx_tail & MIDI_TX_RING_MASK]; tx_tail++;
    }

    if (n > 0) {
        USBD_WriteEP(usbd_midi_ep_bulkin | 0x80, USBD_MIDI_BulkInBuf, n);
    } else {
        tx_idle = 1;   /* nothing left; next send_stream will re-kick */
    }
}

/*--------------------------------------------------------------------------*
 *  Bulk OUT: host -> device. Decode 4-byte packets to a raw MIDI stream.
 *--------------------------------------------------------------------------*/
void USBD_MIDI_EP_BULKOUT_Event(uint32_t event)
{
    uint8_t  decoded[MIDI_DECODE_BUF_SIZE];   /* worst case 3 bytes / packet */
    uint16_t got;
    uint16_t i;
    uint16_t out = 0;
    (void)event;

    got = USBD_ReadEP(usbd_midi_ep_bulkout, USBD_MIDI_BulkOutBuf, USBD_MIDI_BulkBufSize);

    for (i = 0; (i + 4u) <= got; i += 4u) {
        uint8_t cin = USBD_MIDI_BulkOutBuf[i] & 0x0F;
        uint8_t l   = cin_len(cin);
        uint8_t j;
        if (cin < 0x2) {
            continue;   /* 0x0/0x1 reserved (misc / cable events) */
        }
        for (j = 0; j < l && out < sizeof(decoded); j++) {
            decoded[out++] = USBD_MIDI_BulkOutBuf[i + 1u + j];
        }
    }

    if (out > 0) {
        usbd_midi_on_receive(decoded, out);
    }
}

void USBD_MIDI_EP_BULK_Event(uint32_t event)
{
    if (event & USBD_EVT_OUT) {
        USBD_MIDI_EP_BULKOUT_Event(0);
    }
    if (event & USBD_EVT_IN) {
        USBD_MIDI_EP_BULKIN_Event(0);
    }
}
