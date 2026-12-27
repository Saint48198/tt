import { TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountriesService } from '../../services/countries.service';
import { GeocodeService } from '../../services/geocode.service';
import { PhotosService } from '../../services/photos.service';
import { BulkUploadDialogComponent } from './bulk-upload-dialog.component';
import { uploadSummary } from './upload-summary';

describe('Bulk upload dialog', () => {
  const uploadPhotos = vi.fn();
  const close = vi.fn();
  /** Lets a test decide when each file finishes reading */
  let finishReading: Record<string, () => void>;

  beforeEach(() => {
    uploadPhotos.mockReset();
    close.mockReset();
    finishReading = {};
    URL.createObjectURL ??= () => '';
    URL.revokeObjectURL ??= () => undefined;
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
    vi.spyOn(URL, 'revokeObjectURL').mockReturnValue(undefined);
    vi.spyOn(console, 'warn').mockReturnValue(undefined);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: MatDialogRef, useValue: { close } },
        { provide: PhotosService, useValue: { uploadPhotos } },
        { provide: CountriesService, useValue: {} },
        { provide: GeocodeService, useValue: {} },
      ],
    });
  });
  afterEach(() => vi.restoreAllMocks());

  function photo(name: string, content = name): File {
    const file = new File([content], name, { type: 'image/jpeg', lastModified: 1 });
    const buffer = new TextEncoder().encode(content).buffer as ArrayBuffer;
    const ready = new Promise<void>((resolve) => (finishReading[content] = resolve));
    file.arrayBuffer = () => ready.then(() => buffer);
    return file;
  }

  function open(files: File[]) {
    const dialog = TestBed.createComponent(BulkUploadDialogComponent).componentInstance;
    const add = (list: File[]) =>
      dialog.onFileSelected({ target: { files: list, value: '' } } as unknown as Event);
    return { dialog, add, done: add(files) };
  }

  it('gives each photo its own data when one is removed during processing', async () => {
    const { dialog, done } = open([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    expect(dialog.processing()).toBe(true);
    dialog.upload();
    expect(uploadPhotos).not.toHaveBeenCalled();

    dialog.removeFile(dialog.files()[0].id);
    Object.values(finishReading).forEach((finish) => finish());
    await done;

    const files = dialog.files();
    expect(files.map((f) => [f.name, f.file.name, f.status])).toEqual([
      ['b.jpg', 'b.jpg', 'ready'],
      ['c.jpg', 'c.jpg', 'ready'],
    ]);
    expect(files[0].contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(files[0].contentHash).not.toBe(files[1].contentHash);
  });

  it('keeps processing a new selection after the first one is cleared', async () => {
    const { dialog, add, done } = open(['1', '2', '3', '4', '5'].map((n) => photo(n + '.jpg')));
    dialog.clearAll();
    const second = add([photo('new.jpg')]);
    Object.values(finishReading).forEach((finish) => finish());
    await Promise.all([done, second]);
    expect(dialog.files().map((f) => [f.name, f.status])).toEqual([['new.jpg', 'ready']]);
    expect(dialog.processingStage()).toBe('idle');
  });

  it('accepts a dropped HEIC photo without a type, but no other files', async () => {
    const { dialog } = open([]);
    const files = [new File(['a'], 'IMG_1.HEIC'), new File(['b'], 'notes.txt')];
    await dialog.onDrop({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files },
    } as unknown as DragEvent);
    expect(dialog.files().map((f) => f.name)).toEqual(['IMG_1.HEIC']);
  });

  it('lists different photos that share a filename, and matches results by position', async () => {
    const { dialog, add, done } = open([photo('IMG_1.jpg', 'first')]);
    const other = photo('IMG_1.jpg', 'another');
    const second = add([other]);
    const repeated = add([other]);
    Object.values(finishReading).forEach((finish) => finish());
    await Promise.all([done, second, repeated]);
    expect(dialog.files()).toHaveLength(2);

    dialog.files.update((files) =>
      files.map((f, i) => ({ ...f, status: 'ready' as const, exif: { title: `Title ${i}` } }))
    );
    const duplicates = [{ index: 0, filename: 'IMG_1.jpg' }];
    uploadPhotos.mockReturnValue(
      of({ images: [{ index: 1, public_id: 'key', content_hash: 'h' }], duplicates, failed: [] })
    );
    dialog.upload();
    const result = close.mock.calls[0][0];
    expect(result.count).toBe(1);
    expect(result.duplicates).toEqual(duplicates);
    expect(result.images[0]).toMatchObject({ content_hash: 'h', exif: { title: 'Title 1' } });
  });

  it('describes added, skipped and failed photos separately', () => {
    expect(
      uploadSummary({
        added: 2,
        duplicates: ['a.jpg'],
        failed: [{ filename: 'b.jpg', error: 'S3 offline' }],
      })
    ).toBe(
      '2 photos added. 1 duplicate skipped, already in the library: a.jpg. 1 photo failed: b.jpg (S3 offline)'
    );
  });
});
