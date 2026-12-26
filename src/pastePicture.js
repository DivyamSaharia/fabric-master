// A picture from the clipboard for the Chatbot (1.49.0): Ctrl V on a laptop, the phone's own Paste in the message box, or
// the paste button.

const PICTURE_NAME = /^[^\n]+\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i;

// The picture in a paste, or null when the paste is words. Cells copied from Excel come as words and a picture of
// themselves: the words win, as before. A picture file copied in Finder brings only its name as words.
export function pictureInPaste(data) {
  if (!data) return null;
  const files = [...(data.files || [])];
  if (!files.length) for (const it of data.items || []) if (it.kind === 'file') { const f = it.getAsFile(); if (f) files.push(f); }
  const pic = files.find((f) => /^image\//.test(f.type));
  if (!pic) return null;
  const words = String((data.getData && data.getData('text/plain')) || '').trim();
  return !words || PICTURE_NAME.test(words) ? pic : null;
}

export const canReadClipboard = () => typeof navigator !== 'undefined' && !!(navigator.clipboard && navigator.clipboard.read);

// The picture on the clipboard now. Must be called straight from a tap: the phone asks the person first.
export async function pictureOnClipboard() {
  let items;
  try {
    items = await navigator.clipboard.read();
  } catch (e) {
    throw new Error(e && e.name === 'NotAllowedError' ? 'The paste was not allowed. Tap the button again and allow it, or use the camera button.' : 'Could not read the clipboard. Use the camera button instead.');
  }
  for (const it of items) {
    const type = it.types.find((t) => /^image\//.test(t));
    if (type) return it.getType(type);
  }
  // An iPhone lists a photo copied in Photos (a JPEG) here as an item with no types. Its own Paste does bring the photo, once the
  // keyboard is open.
  if (items.some((it) => !it.types.length)) throw new Error('The phone did not give the photo to this button. Tap the message box, then hold it and tap Paste, or use the camera button.');
  throw new Error('No picture is copied. Copy the picture first, or use the camera button.');
}
