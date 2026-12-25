/**
 * @file    midi_bridge.h
 * @brief   Target(nRF52833) UART <-> USB-MIDI bridge (S-LiNK 2.0 over USB-MIDI).
 * Copyright (c) 2026 S-LiNK Consortium
 * SPDX-License-Identifier: Apache-2.0
 */
#ifndef __MIDI_BRIDGE_H__
#define __MIDI_BRIDGE_H__

#ifdef __cplusplus
extern "C" {
#endif

/* Drain the target UART and forward its MIDI byte stream to the
 * host as USB-MIDI. Call periodically (wired into board_30ms_hook()). */
void midi_bridge_process(void);

#ifdef __cplusplus
}
#endif

#endif /* __MIDI_BRIDGE_H__ */
