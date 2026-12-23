// n8ao also offers a pass for the "postprocessing" library, which this extension doesn't use (it uses three's own
// EffectComposer). This stand-in keeps that library (~150 KB) out of the bundle.
export class Pass { constructor() {} }
