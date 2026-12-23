import React, { useEffect, useRef, useState } from 'react';
import { put, del } from '../api.js';
import { getInitials } from './DashboardShared.jsx';

// Shared profile picture. Shows the picture when the user has one; otherwise (or if it fails to
// load) the initials, exactly as before. `src` is the API's avatar_url, which already carries a
// version (?v=...) so a new picture appears immediately.
// `className` sets size, shape and the initials' colours, e.g. "h-8 w-8 rounded-lg bg-brand-forest text-white text-xs".
export function Avatar({ name = '', src, className = '', alt }) {
  const [failed, setFailed] = useState('');
  const showImage = Boolean(src) && failed !== src;
  return (
    <span className={`inline-flex shrink-0 items-center justify-center overflow-hidden font-extrabold select-none ${className}`}>
      {showImage ? (
        <img
          src={src}
          alt={alt ?? `Profile picture of ${name || 'this user'}`}
          className="h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(src)}
        />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}

// ---------- Uploading ----------
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_INPUT_BYTES = 20 * 1024 * 1024; // the original file, before it is resized
const MAX_UPLOAD_BYTES = 500 * 1024; // must match the server limit
const SIZE = 400;

async function loadImage(file) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back below */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}
const toBlob = (canvas, type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));

// Crops the picture to a centred square, resizes it to 400x400 and compresses it (WebP, or JPEG on
// browsers that cannot make WebP), lowering the quality until it fits the 500 KB limit.
export async function prepareAvatar(file) {
  const img = await loadImage(file);
  const w = img.width, h = img.height;
  if (!w || !h) throw new Error('This picture could not be read. Please choose another one.');
  const side = Math.min(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // transparent PNGs get a white background
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, SIZE, SIZE);
  img.close?.();
  for (const quality of [0.85, 0.75, 0.6, 0.45]) {
    let blob = await toBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await toBlob(canvas, 'image/jpeg', quality);
    if (blob && blob.size <= MAX_UPLOAD_BYTES) return blob;
  }
  throw new Error('This picture is too large even after resizing. Please choose another one.');
}
const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(new Error('This picture could not be read. Please choose another one.'));
  r.readAsDataURL(blob);
});

// Upload / change / remove a profile picture with a preview. `userId` is whose picture this is
// (the signed-in user, or an elderly user when a coordinator/admin manages it). The server
// decides who is allowed. onChange receives the updated user from the API.
export function AvatarEditor({ userId, name, src, onChange, title = 'Profile picture', self = true }) {
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(null); // { blob, url }
  const [busy, setBusy] = useState(''); // '' | 'preparing' | 'saving' | 'removing'
  const [msg, setMsg] = useState(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const whose = self ? 'your' : `${name || 'this person'}'s`;

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setMsg(null);
    if (!ALLOWED_TYPES.includes(file.type)) { setMsg({ type: 'error', text: 'Please choose a JPG, PNG or WebP picture.' }); return; }
    if (file.size > MAX_INPUT_BYTES) { setMsg({ type: 'error', text: 'This picture is too large. Please choose one under 20 MB.' }); return; }
    setBusy('preparing');
    try {
      const blob = await prepareAvatar(file);
      setPreview({ blob, url: URL.createObjectURL(blob) });
    } catch (err) {
      setMsg({ type: 'error', text: err.message || 'This picture could not be read. Please choose another one.' });
    } finally { setBusy(''); }
  }

  async function save() {
    if (!preview) return;
    setBusy('saving'); setMsg(null);
    try {
      const d = await put(`/api/users/${userId}/avatar`, { image: await blobToDataUrl(preview.blob) });
      setPreview(null);
      setMsg({ type: 'success', text: d.message || 'Profile picture saved.' });
      onChange?.(d.user);
    } catch (err) {
      setMsg({ type: 'error', text: err.message || 'Could not save the picture. Please try again.' });
    } finally { setBusy(''); }
  }

  async function remove() {
    if (!confirm(`Remove ${whose} profile picture? Initials will be shown instead.`)) return;
    setBusy('removing'); setMsg(null);
    try {
      const d = await del(`/api/users/${userId}/avatar`);
      setMsg({ type: 'success', text: d.message || 'Profile picture removed.' });
      onChange?.(d.user);
    } catch (err) {
      setMsg({ type: 'error', text: err.message || 'Could not remove the picture. Please try again.' });
    } finally { setBusy(''); }
  }

  const disabled = Boolean(busy);
  return (
    <section className="space-y-3" aria-label={title}>
      <h3 className="text-lg font-black text-brand-forest">{title}</h3>
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <div className="flex items-center gap-4">
          <Avatar
            name={name}
            src={preview ? preview.url : src}
            alt={preview ? `Preview of ${whose} new profile picture` : undefined}
            className="h-24 w-24 rounded-full bg-brand-forest text-white text-2xl ring-4 ring-brand-mint"
          />
          {preview && <p className="text-sm font-semibold text-brand-muted max-w-[12rem]">Preview. Press “Save picture” to use it.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onFile} />
          {preview ? (
            <>
              <button type="button" className="btn-primary min-h-[48px]" disabled={disabled} onClick={save}>
                {busy === 'saving' ? 'Saving…' : 'Save picture'}
              </button>
              <button type="button" className="btn-light min-h-[48px]" disabled={disabled} onClick={() => setPreview(null)}>Cancel</button>
            </>
          ) : (
            <>
              <button type="button" className="btn-primary min-h-[48px]" disabled={disabled} onClick={() => inputRef.current?.click()}>
                {busy === 'preparing' ? 'Preparing picture…' : src ? 'Change picture' : 'Upload picture'}
              </button>
              {src && (
                <button type="button" className="btn-light min-h-[48px]" disabled={disabled} onClick={remove}>
                  {busy === 'removing' ? 'Removing…' : 'Remove picture'}
                </button>
              )}
            </>
          )}
        </div>
      </div>
      <p className="text-sm text-brand-muted">JPG, PNG or WebP. The picture is cropped to a square and made smaller automatically.</p>
      <div aria-live="polite">
        {busy && <p role="status" className="text-sm font-semibold text-brand-forest">{busy === 'preparing' ? 'Preparing picture…' : busy === 'saving' ? 'Saving picture…' : 'Removing picture…'}</p>}
        {msg && <p role={msg.type === 'error' ? 'alert' : 'status'} className={`rounded-xl border p-3 text-sm font-semibold ${msg.type === 'error' ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-900'}`}>{msg.text}</p>}
      </div>
    </section>
  );
}
