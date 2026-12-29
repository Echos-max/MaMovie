"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerSourceAdapter = registerSourceAdapter;
exports.unregisterSourceAdapter = unregisterSourceAdapter;
exports.getSourceAdapter = getSourceAdapter;
exports.getRegisteredSourceAdapters = getRegisteredSourceAdapters;
const cjys_adapter_1 = require("./source-adapters/cjys-adapter");
const adapters = new Map();
function registerSourceAdapter(adapter) {
    adapters.set(adapter.id, adapter);
}
function unregisterSourceAdapter(id) {
    adapters.delete(id);
}
function getSourceAdapter(id) {
    return adapters.get(id);
}
function getRegisteredSourceAdapters() {
    return Array.from(adapters.keys());
}
registerSourceAdapter(cjys_adapter_1.cjysAdapter);
