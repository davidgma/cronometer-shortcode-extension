// Copyright (C) 2026 David Ma
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Purpose: Backwards-compatible barrel re-exporting all pure Cronometer GWT-RPC v7
 * domain modules (`rpc/rpcCore.ts`, `rpc/foodRpc.ts`, `rpc/ordersRpc.ts`,
 * `rpc/noteRpc.ts`, `rpc/exerciseRpc.ts`, `rpc/biometricRpc.ts`).
 * Docs:
 * - MDN ES Modules export: https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/export
 */

export * from './rpc/rpcCore.ts';
export * from './rpc/foodRpc.ts';
export * from './rpc/ordersRpc.ts';
export * from './rpc/noteRpc.ts';
export * from './rpc/exerciseRpc.ts';
export * from './rpc/biometricRpc.ts';
