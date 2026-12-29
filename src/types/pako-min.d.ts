declare module '*/pako.min.js' {
  const pako: {
    ungzip?: (input: Uint8Array) => Uint8Array;
    inflate?: (input: Uint8Array) => Uint8Array;
    default?: { ungzip?: (input: Uint8Array) => Uint8Array; inflate?: (input: Uint8Array) => Uint8Array };
  };
  export = pako;
}
