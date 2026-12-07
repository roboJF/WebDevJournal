import { loadEntryImage } from './entryImages.js';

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
      const blob = await loadEntryImage(entry.id, index, imageUrl, encryptionKey);
      const image = await decodeImage(blob);
      pdf.addPage('a4', image.width > image.height ? 'landscape' : 'portrait');
      const attachmentPageWidth = pdf.internal.pageSize.getWidth();
      const imageTop = margin + 18;
      const availableWidth = attachmentPageWidth - 2 * margin;
      const availableHeight = pdf.internal.pageSize.getHeight() - imageTop - margin;
      const scale = Math.min(availableWidth / image.width, availableHeight / image.height, 1);
      const imageWidth = image.width * scale;
      const imageHeight = image.height * scale;

      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(11);
      pdf.text(`Image ${index + 1} of ${entry.images.length}`, margin, margin);
      pdf.addImage(
        image.data,
        'PNG',
        (attachmentPageWidth - imageWidth) / 2,
        imageTop + (availableHeight - imageHeight) / 2,
        imageWidth,
        imageHeight,
      );
    }
  }

  const titleSlug =
    entry.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'entry';
  pdf.save(`muse-${entry.date}-${titleSlug}.pdf`);
}
