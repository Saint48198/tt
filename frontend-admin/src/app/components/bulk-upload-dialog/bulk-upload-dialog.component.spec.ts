import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { Subject, of, throwError } from 'rxjs';
import ExifReader from 'exifreader';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CountriesService } from '../../services/countries.service';
import { GeocodeService } from '../../services/geocode.service';
import { PhotosService } from '../../services/photos.service';
import { BulkUploadDialogComponent } from './bulk-upload-dialog.component';
import { uploadSummary } from './upload-summary';

describe('Bulk upload dialog', () => {
  const uploadPhotos = vi.fn();
  const close = vi.fn();
  const reverseGeocode = vi.fn();
  const getAllCountries = vi.fn();
  const dialogData = { showCountrySelect: false };
  /** Lets a test decide when each file finishes reading */
  let finishReading: Record<string, () => void>;

  beforeEach(() => {
    uploadPhotos.mockReset();
    close.mockReset();
    reverseGeocode.mockReset();
    getAllCountries.mockReset();
    dialogData.showCountrySelect = false;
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
        { provide: CountriesService, useValue: { getAllCountries } },
        { provide: GeocodeService, useValue: { reverseGeocode } },
        { provide: MAT_DIALOG_DATA, useValue: dialogData },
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
    const fixture = TestBed.createComponent(BulkUploadDialogComponent);
    const dialog = fixture.componentInstance;
    const add = (list: File[]) =>
      dialog.onFileSelected({ target: { files: list, value: '' } } as unknown as Event);
    add(files);
    const prepared = () => vi.waitFor(() => expect(dialog.processing()).toBe(false));
    return { fixture, dialog, add, prepared };
  }

  it('gives each photo its own data when one is removed during processing', async () => {
    const { dialog, prepared } = open([photo('a.jpg'), photo('b.jpg'), photo('c.jpg')]);
    expect(dialog.processing()).toBe(true);
    dialog.upload();
    expect(uploadPhotos).not.toHaveBeenCalled();

    dialog.removeFile(dialog.files()[0].id);
    Object.values(finishReading).forEach((finish) => finish());
    await prepared();

    const files = dialog.files();
    expect(files.map((f) => [f.name, f.file.name, f.status])).toEqual([
      ['b.jpg', 'b.jpg', 'ready'],
      ['c.jpg', 'c.jpg', 'ready'],
    ]);
    expect(files[0].contentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(files[0].contentHash).not.toBe(files[1].contentHash);
  });

  it('keeps processing a new selection after the first one is cleared', async () => {
    const { dialog, add, prepared } = open(['1', '2', '3', '4', '5'].map((n) => photo(n + '.jpg')));
    dialog.clearAll();
    add([photo('new.jpg')]);
    Object.values(finishReading).forEach((finish) => finish());
    await prepared();
    expect(dialog.files().map((f) => [f.name, f.status])).toEqual([['new.jpg', 'ready']]);
    expect(dialog.processingStage()).toBe('idle');
  });

  it('accepts a dropped HEIC photo without a type, but no other files', async () => {
    const { dialog } = open([]);
    const files = [new File(['a'], 'IMG_1.HEIC'), new File(['b'], 'notes.txt')];
    dialog.onDrop({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
      dataTransfer: { files },
    } as unknown as DragEvent);
    expect(dialog.files().map((f) => f.name)).toEqual(['IMG_1.HEIC']);
  });

  it('lists different photos that share a filename, and matches results by position', async () => {
    const { dialog, add, prepared } = open([photo('IMG_1.jpg', 'first')]);
    const other = photo('IMG_1.jpg', 'another');
    add([other]);
    add([other]);
    Object.values(finishReading).forEach((finish) => finish());
    await prepared();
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

  it('prepares files one at a time, in order, and skips one removed before its turn', async () => {
    const files = [photo('a.jpg'), photo('b.jpg'), photo('c.jpg')];
    const reads = files.map((file) => vi.spyOn(file, 'arrayBuffer'));
    const { dialog, prepared } = open(files);
    await vi.waitFor(() => expect(reads[0]).toHaveBeenCalled());
    expect(reads[1]).not.toHaveBeenCalled();

    dialog.removeFile(dialog.files()[1].id);
    Object.values(finishReading).forEach((finish) => finish());
    await prepared();
    expect(reads[1]).not.toHaveBeenCalled();
    expect(dialog.files().map((f) => [f.name, f.status])).toEqual([
      ['a.jpg', 'ready'],
      ['c.jpg', 'ready'],
    ]);
  });

  it('marks only the file that cannot be read and continues with the rest', async () => {
    const files = [photo('bad.jpg'), photo('good.jpg')];
    files[0].arrayBuffer = () => Promise.reject(new Error('unreadable'));
    finishReading['good.jpg']();
    const { dialog, prepared } = open(files);
    await prepared();
    expect(dialog.files().map((f) => [f.name, f.status, f.errorMessage])).toEqual([
      ['bad.jpg', 'error', 'Failed to process file'],
      ['good.jpg', 'ready', undefined],
    ]);
  });

  it('uploads the original when a large photo cannot be resized', async () => {
    vi.stubGlobal(
      'Image',
      class {
        onerror?: () => void;
        set src(_url: string) {
          queueMicrotask(() => this.onerror?.());
        }
      }
    );
    const large = photo('large.jpg', 'x'.repeat(600 * 1024));
    Object.values(finishReading).forEach((finish) => finish());
    const { dialog, prepared } = open([large]);
    await prepared();
    vi.unstubAllGlobals();
    expect(dialog.files()[0].status).toBe('ready');
    expect(dialog.files()[0].file).toBe(large);
  });

  describe('country detection', () => {
    const france = { id: 1, name: 'France', abbreviation: 'FR' };

    /** Opens the dialog with one photo per position. A photo without a position has no GPS data. */
    async function detect(positions: ([number, number] | null)[]) {
      dialogData.showCountrySelect = true;
      vi.spyOn(ExifReader, 'load').mockImplementation(((buffer: ArrayBuffer) => {
        const position = positions[Number(new TextDecoder().decode(buffer))];
        return position ? { gps: { Latitude: position[0], Longitude: position[1] } } : {};
      }) as unknown as typeof ExifReader.load);
      const files = positions.map((_, i) => photo(`${i}.jpg`, String(i)));
      Object.values(finishReading).forEach((finish) => finish());
      const { fixture, dialog, add, prepared } = open([]);
      fixture.detectChanges();
      add(files);
      await prepared();
      await new Promise((resolve) => setTimeout(resolve));
      return dialog;
    }

    it('looks up each place once and selects the country, ignoring a failed lookup', async () => {
      getAllCountries.mockReturnValue(of({ countries: [france] }));
      reverseGeocode
        .mockReturnValueOnce(throwError(() => new Error('offline')))
        .mockReturnValueOnce(of({ country: 'France' }));
      const dialog = await detect([[10, 10], null, [48.851, 2.351], [48.852, 2.352]]);
      expect(reverseGeocode.mock.calls).toEqual([
        [10, 10],
        [48.851, 2.351],
      ]);
      expect(dialog.selectedCountry()).toBe('France');
      expect(dialog.detectingCountry()).toBe(false);
    });

    it('waits for each lookup before the next one', async () => {
      getAllCountries.mockReturnValue(of({ countries: [france] }));
      const first = new Subject<{ country: string }>();
      reverseGeocode.mockReturnValueOnce(first).mockReturnValueOnce(of({ country: 'Spain' }));
      const dialog = await detect([
        [48, 2],
        [40, -3],
      ]);
      expect(reverseGeocode).toHaveBeenCalledTimes(1);
      expect(dialog.detectingCountry()).toBe(true);
      first.next({ country: 'France' });
      first.complete();
      await vi.waitFor(() => expect(dialog.detectingCountry()).toBe(false));
      expect(dialog.countryMismatchWarning()).toContain('France, Spain');
      expect(dialog.selectedCountry()).toBe('');
    });

    it('loads the country list again when it was empty, and reports an unknown country', async () => {
      getAllCountries
        .mockReturnValueOnce(of({ countries: [] }))
        .mockReturnValueOnce(of({ countries: [france] }));
      reverseGeocode.mockReturnValue(of({ country: 'Spain' }));
      const dialog = await detect([[40, -3]]);
      expect(getAllCountries).toHaveBeenCalledTimes(2);
      expect(dialog.detectedCountryName()).toBe('Spain');
      expect(dialog.detectingCountry()).toBe(false);
    });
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
