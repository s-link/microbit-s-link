/**
 * @file    uart.h
 * @brief
 *
 * DAPLink Interface Firmware
 * Copyright (c) 2009-2016, ARM Limited, All Rights Reserved
 * Modified for S-LiNK 2.0 (USB-MIDI support), 2026, S-LiNK Consortium
 * SPDX-License-Identifier: Apache-2.0
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may
 * not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS, WITHOUT
 * WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#ifndef UART_H
#define UART_H

#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Parity enumerator */
typedef enum {
    UART_PARITY_NONE    = 0,
    UART_PARITY_ODD     = 1,
    UART_PARITY_EVEN    = 2,
    UART_PARITY_MARK    = 3,
    UART_PARITY_SPACE   = 4
} UART_Parity;

/* Stop Bits enumerator */
typedef enum {
    UART_STOP_BITS_1    = 0,
    UART_STOP_BITS_1_5  = 1,
    UART_STOP_BITS_2    = 2
} UART_StopBits;

/* Data Bits enumerator */
typedef enum {
    UART_DATA_BITS_5    = 5,
    UART_DATA_BITS_6    = 6,
    UART_DATA_BITS_7    = 7,
    UART_DATA_BITS_8    = 8,
    UART_DATA_BITS_16   = 16
} UART_DataBits;

/* Flow control enumerator */
typedef enum {
    UART_FLOW_CONTROL_NONE     = 0,
    UART_FLOW_CONTROL_RTS_CTS  = 1,
    UART_FLOW_CONTROL_XON_XOFF = 2
} UART_FlowControl;

/* UART Port Properties structure */
typedef struct {
    uint32_t           Baudrate;
    UART_DataBits      DataBits;
    UART_Parity        Parity;
    UART_StopBits      StopBits;
    UART_FlowControl   FlowControl;
} UART_Configuration;

/*-----------------------------------------------------------------------------
 * FUNCTION PROTOTYPES
 *----------------------------------------------------------------------------*/

/* UART driver function prototypes */
extern int32_t uart_initialize(void);
extern int32_t uart_uninitialize(void);
extern int32_t uart_reset(void);
extern int32_t uart_set_configuration(UART_Configuration *config);
extern int32_t uart_get_configuration(UART_Configuration *config);
extern int32_t uart_write_free(void);
extern int32_t uart_write_data(uint8_t *data, uint16_t size);
extern int32_t uart_read_data(uint8_t *data, uint16_t size);
extern void uart_set_control_line_state(uint16_t ctrl_bmp);
extern void uart_software_flow_control(void);
extern void uart_enable_flow_control(bool enabled);

/* Returns non-zero when one consumer owns the UART receive stream exclusively.
 *
 * uart_read_data() destructively consumes the RX ring, so several consumers
 * calling it split the target's byte stream between them and none of them sees
 * a whole message. The CDC path (cdc_process_event) and the CMSIS-DAP vendor
 * UART read (ID_DAP_UART_Read, used by MakeCode's WebUSB serial console) both
 * drain it unconditionally, so on a board where the USB-MIDI bridge is the
 * intended consumer they silently swallow its traffic.
 *
 * The default is 0 (shared, original DAPLink behaviour). The MIDI bridge
 * overrides this to 1 so that only it drains the UART. Transmit is unaffected.
 */
extern uint8_t uart_reader_is_exclusive(void);

#ifdef __cplusplus
}
#endif

#endif
