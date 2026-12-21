function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't read that image. Try a JPEG or PNG."));
    img.src = src;
  });
}

/** Shrink an uploaded image so its long side is at most maxPx, as a JPEG data URL (quality 0.85). */
export async function downscaleImage(file: File, maxPx = 1024): Promise<string> {
  return (await downscaleImageSized(file, maxPx)).dataUrl;
}

/** downscaleImage, with the image's full pixel size (for its proportions). */
export async function downscaleImageSized(file: File, maxPx = 1024): Promise<{ dataUrl: string; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight, 1));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d');
    if (!g) throw new Error("Couldn't process the image in this browser.");
    g.fillStyle = '#ffffff'; // JPEG has no alpha; flatten transparency onto white
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.85), width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
