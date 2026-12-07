import { api } from '../api/client.js';
import { isEncryptedImageUrl } from './imageEncryption.js';

async function fetchLegacyImage(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download an image attachment (${response.status}).`);
  }
  return response.blob();
}

async function decodeImage(blob) {
  if (!blob.type.startsWith('image/')) {
    throw new Error('A journal attachment is not a valid image.');
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();

    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not process a journal image.');
    context.drawImage(image, 0, 0);

    return {
      data: canvas.toDataURL('image/png'),
      width: image.naturalWidth,
      height: image.naturalHeight,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function downloadJournalEntry(entry, encryptionKey) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 48;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const textWidth = pageWidth - margin * 2;
  let y = margin;

  function addText(text, { size = 11, style = 'normal', spacing = 0 } = {}) {
    pdf.setFont('helvetica', style);
    pdf.setFontSize(size);
    const lines = pdf.splitTextToSize(text, textWidth);
    const lineHeight = size * 1.4;

    for (const line of lines) {
      if (y + lineHeight > pageHeight - margin) {
        pdf.addPage();
        y = margin;
      }
      pdf.text(line, margin, y);
      y += lineHeight;
    }

    y += spacing;
  }

  pdf.setProperties({ title: entry.title, subject: `Journal entry from ${entry.date}` });
  addText(entry.title, { size: 20, style: 'bold', spacing: 12 });
  addText(`Date: ${entry.date}`, { size: 11, spacing: 16 });
  addText(entry.content, { spacing: 12 });

  if (entry.images?.length) {
    for (const [index, imageUrl] of entry.images.entries()) {
      const blob = isEncryptedImageUrl(imageUrl)
        ? await api.entryImage(entry.id, index, encryptionKey)
        : await fetchLegacyImage(imageUrl);
      const image = await decodeImage(blob);
      const maxImageHeight = pageHeight - margin * 2 - 32;
      const scale = Math.min(textWidth / image.width, maxImageHeight / image.height, 1);
      const imageWidth = image.width * scale;
      const imageHeight = image.height * scale;
      const headingHeight = 14 * 1.4 + 4;

      if (y + headingHeight + imageHeight > pageHeight - margin) {
        pdf.addPage();
        y = margin;
      }

      pdf.addImage(image.data, 'PNG', margin, y, imageWidth, imageHeight);
      y += imageHeight + 16;
    }
  }

  const titleSlug =
    entry.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'entry';
  pdf.save(`muse-${entry.date}-${titleSlug}.pdf`);
}
