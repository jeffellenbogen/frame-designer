import type { FrameDims, FrameSpec, Project } from '../model/types';
import { roomWallOf } from '../model/room';
import { BACKING_THICKNESS, GLASS_THICKNESS, MAT_COLORS, MAT_THICKNESS, WOOD_TONES } from '../model/defaults';
import {
  button, checkField, el, inchField, presetInchField, section, selectField, setFieldDisabled, setFieldValue, swatchField, typedSlot,
} from './fields';
import { downscaleImageSized } from './image';
import { followRatio } from '../model/artRatio';
import { artImageUrl } from '../scene/frameMesh';
import { dataUrlToBlob } from '../model/projectPhotos';
import type { PhotoStore } from '../model/photoStore';

export interface FrameForm {
  el: HTMLElement;
  /** Push values that change from elsewhere (auto rabbet depth, dragged or clamped placement). */
  refresh(dims: FrameDims): void;
}

function pair(...fields: HTMLElement[]): HTMLElement {
  const r = el('div', 'field-row');
  r.append(...fields);
  return r;
}

function artworkSection(f: FrameSpec, onChange: () => void, photos: PhotoStore): HTMLElement {
  const thumb = el('div', 'art-thumb');
  const status = el('p', 'art-status');
  const file = el('input');
  file.type = 'file';
  file.accept = 'image/*';
  file.hidden = true;
  const width = inchField('Width', f.art.width, n => {
    f.art.width = n;
    if (f.art.keepRatio) { followRatio(f, 'width'); setFieldValue(height, f.art.height); }
    onChange();
  }, { positive: true, typed: typedSlot(f, 'art.width') });
  const height = inchField('Height', f.art.height, n => {
    f.art.height = n;
    if (f.art.keepRatio) { followRatio(f, 'height'); setFieldValue(width, f.art.width); }
    onChange();
  }, { positive: true, typed: typedSlot(f, 'art.height') });
  const keep = checkField('Keep image proportions', !!f.art.keepRatio, v => {
    if (v) {
      f.art.keepRatio = true;
      followRatio(f, 'width');
      setFieldValue(height, f.art.height);
    } else {
      delete f.art.keepRatio;
    }
    onChange();
  });
  const showKeep = () => {
    keep.hidden = !f.art.ratio;
    (keep.querySelector('input') as HTMLInputElement).checked = !!f.art.keepRatio;
  };
  showKeep();
  const clear = button('Clear', () => {
    f.art.imageKey = null;
    delete f.art.ratio;
    delete f.art.keepRatio;
    showKeep();
    paint();
    onChange();
  }, 'btn btn-quiet');
  const paint = () => {
    const key = f.art.imageKey;
    const shown = (has: boolean) => {
      thumb.classList.toggle('has-image', has);
      thumb.textContent = has ? '' : 'No image — a neutral placeholder is shown';
    };
    thumb.style.backgroundImage = '';
    shown(!!key);
    clear.hidden = !key; // a key whose photo is missing can still be cleared
    if (key) {
      void artImageUrl(key).then(url => {
        if (f.art.imageKey !== key) return;
        if (url) thumb.style.backgroundImage = `url("${url}")`;
        else shown(false); // the photo never arrived: the placeholder is what the frame shows
      });
    }
  };
  file.addEventListener('change', async () => {
    const picked = file.files?.[0];
    file.value = '';
    if (!picked) return;
    status.textContent = 'Loading image…';
    status.className = 'art-status';
    try {
      const img = await downscaleImageSized(picked);
      f.art.imageKey = await photos.put(dataUrlToBlob(img.dataUrl));
      // A new image sets the proportions: Width stays, Height follows the image.
      f.art.ratio = img.width / img.height;
      f.art.keepRatio = true;
      followRatio(f, 'width');
      setFieldValue(height, f.art.height);
      showKeep();
      status.textContent = '';
      paint();
      onChange();
    } catch (e) {
      status.textContent = e instanceof Error ? e.message : "Couldn't read that image.";
      status.className = 'art-status error';
    }
  });
  paint();
  const actions = el('div', 'art-actions');
  actions.append(button('Upload image…', () => file.click()), clear, file);
  return section(
    'Artwork',
    pair(width, height),
    keep,
    inchField('Thickness', f.art.thickness, n => { f.art.thickness = n; onChange(); }, { typed: typedSlot(f, 'art.thickness') }),
    thumb, actions, status,
  );
}

function matSection(f: FrameSpec, onChange: () => void): HTMLElement {
  const m = f.mat;
  const bottom = inchField('Bottom reveal', m.revealBottom, n => { m.revealBottom = n; onChange(); }, { typed: typedSlot(f, 'mat.revealBottom') });
  const body = el('div', 'toggle-body');
  body.hidden = !m.enabled;
  body.append(
    pair(
      inchField('Reveal', m.reveal, n => {
        // A uniform mat stays uniform; a weighted bottom is left alone.
        if (Math.abs(m.revealBottom - m.reveal) < 1e-9) { m.revealBottom = n; setFieldValue(bottom, n); }
        m.reveal = n;
        onChange();
      }, { typed: typedSlot(f, 'mat.reveal') }),
      bottom,
    ),
    inchField('Overlap onto art', m.overlap, n => { m.overlap = n; onChange(); }, { typed: typedSlot(f, 'mat.overlap') }),
    presetInchField('Thickness', MAT_THICKNESS, m.thickness, n => { m.thickness = n; onChange(); }, typedSlot(f, 'mat.thickness')),
    swatchField('Color', MAT_COLORS, m.color, v => { m.color = v; onChange(); }),
  );
  return section('Mat', checkField('Use a mat', m.enabled, v => { m.enabled = v; body.hidden = !v; onChange(); }), body);
}

function glassSection(f: FrameSpec, onChange: () => void): HTMLElement {
  const body = el('div', 'toggle-body');
  body.hidden = !f.glass.enabled;
  body.append(presetInchField('Thickness', GLASS_THICKNESS, f.glass.thickness, n => { f.glass.thickness = n; onChange(); }, typedSlot(f, 'glass.thickness')));
  return section(
    'Glass',
    checkField('Use glass', f.glass.enabled, v => { f.glass.enabled = v; body.hidden = !v; onChange(); }),
    body,
  );
}

function mouldingSection(f: FrameSpec, dims: () => FrameDims, onChange: () => void): { el: HTMLElement; depth: HTMLElement } {
  const mo = f.moulding;
  const depthField = inchField('Rabbet depth', mo.rabbetDepth ?? dims().rabbetDepth, n => { mo.rabbetDepth = n; onChange(); }, { typed: typedSlot(f, 'moulding.rabbetDepth') });
  setFieldDisabled(depthField, mo.rabbetDepth === null);
  const auto = checkField('Auto', mo.rabbetDepth === null, v => {
    // Turning Auto off starts from the current automatic depth.
    mo.rabbetDepth = v ? null : dims().rabbetDepth;
    if (mo.rabbetDepth !== null) setFieldValue(depthField, mo.rabbetDepth);
    setFieldDisabled(depthField, v);
    onChange();
  });
  auto.classList.add('check-inline');
  const depthRow = el('div', 'field-with-check');
  depthRow.append(depthField, auto);
  const s = section(
    'Moulding',
    pair(
      inchField('Face width', mo.faceWidth, n => { mo.faceWidth = n; onChange(); }, { positive: true, typed: typedSlot(f, 'moulding.faceWidth') }),
      inchField('Depth', mo.depth, n => { mo.depth = n; onChange(); }, { positive: true, typed: typedSlot(f, 'moulding.depth') }),
    ),
    inchField('Rabbet width', mo.rabbetWidth, n => { mo.rabbetWidth = n; onChange(); }, { typed: typedSlot(f, 'moulding.rabbetWidth') }),
    depthRow,
    swatchField('Wood tone', WOOD_TONES, mo.woodTone, v => { mo.woodTone = v; onChange(); }),
  );
  return { el: s, depth: depthField };
}

/** The selected frame's parameter sections. Built once per selection; edits mutate `frame` and call onChange. */
export function renderFrameForm(project: Project, frame: FrameSpec, dims: FrameDims, onChange: () => void, photos: PhotoStore): FrameForm {
  const root = el('div', 'frame-form');
  let current = dims; // latest dims from refresh(), so Auto-off starts from the depth on screen
  const moulding = mouldingSection(frame, () => current, onChange);
  root.append(
    artworkSection(frame, onChange, photos),
    matSection(frame, onChange),
    glassSection(frame, onChange),
    section('Backing', presetInchField('Thickness', BACKING_THICKNESS, frame.backing.thickness, n => {
      frame.backing.thickness = n; onChange();
    }, typedSlot(frame, 'backing.thickness'))),
    moulding.el,
    section('Fitting', inchField('Clearance per side', frame.clearance, n => { frame.clearance = n; onChange(); }, { typed: typedSlot(frame, 'clearance') })),
  );

  let px: HTMLElement | null = null;
  let py: HTMLElement | null = null;
  if (project.mode !== 'frame') {
    px = inchField('Center from left', frame.placement.x, n => { frame.placement.x = n; onChange(); }, { commit: 'change', typed: typedSlot(frame, 'placement.x') });
    py = inchField('Center height', frame.placement.y, n => { frame.placement.y = n; onChange(); }, { commit: 'change', typed: typedSlot(frame, 'placement.y') });
    const wall = project.mode === 'room'
      ? [selectField('Wall', [{ label: 'Left', value: 'left' }, { label: 'Right', value: 'right' }], roomWallOf(frame), v => {
        frame.placement.wall = v; onChange();
      })]
      : [];
    root.append(section('Placement', ...wall, pair(px, py), el('p', 'help', 'Height is to the frame center, from the floor. Drag the frame on the wall to move it.')));
  }

  return {
    el: root,
    refresh(d: FrameDims) {
      current = d;
      if (frame.moulding.rabbetDepth === null) setFieldValue(moulding.depth, d.rabbetDepth);
      if (px) setFieldValue(px, frame.placement.x);
      if (py) setFieldValue(py, frame.placement.y);
    },
  };
}
