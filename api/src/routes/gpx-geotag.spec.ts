import express, { NextFunction, Request, Response } from 'express';
import { execFileSync, spawnSync } from 'child_process';
import { once } from 'events';
import { existsSync } from 'fs';
import { Server } from 'http';
import { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import geotag from './gpx-geotag';

// The mock has no exec or execSync, so any shell command would throw.
jest.mock('child_process', () => ({ execFileSync: jest.fn(), spawnSync: jest.fn() }));
jest.mock('../utils/authUtil', () => ({
  requireAdmin: (_req: Request, _res: Response, next: NextFunction) => next(),
}));

const gpx = `<gpx><trkpt lat="10" lon="20"><ele>5</ele><time>2024-01-01T00:00:00Z</time></trkpt>
<trkpt lat="12" lon="22"><ele>7</ele><time>2024-01-01T02:00:00Z</time></trkpt></gpx>`;
let server: Server;

beforeAll(async () => {
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
  server = express().use(geotag).listen(0, '127.0.0.1');
  await once(server, 'listening');
});
afterAll(() => {
  server.close();
  jest.restoreAllMocks();
});
beforeEach(() => {
  (spawnSync as jest.Mock).mockReturnValue({ status: 0 });
  (execFileSync as jest.Mock).mockReset().mockReturnValue('2024:01:01 01:00:00\n');
});

function upload(names: string[], preview = true) {
  const body = new FormData();
  body.append('offset', '0');
  body.append('gpx', new Blob([gpx]), 'track.gpx');
  for (const name of names) body.append('images', new Blob(['image']), name);
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}/api/gpx-geotag?preview=${preview}`, {
    method: 'POST',
    body,
  });
}

const hostile = [
  '$(touch pwned).jpg',
  '`id`.jpg',
  '-delete.jpg',
  '..\\..\\x.jpg',
  'a.jp;g',
  'ok.CR2',
];

it('never passes an uploaded name to exiftool', async () => {
  const response = await upload(hostile);
  const result = await response.json();
  expect(result.failed).toEqual([]);
  expect(result.updated).toHaveLength(hostile.length);
  expect(result.updated[0]).toMatchObject({ name: hostile[0], lat: '11.000000', lon: '21.000000' });

  const calls = (execFileSync as jest.Mock).mock.calls;
  expect(calls).toHaveLength(hostile.length * 3);
  for (const [, args, options] of calls) {
    const file = args[args.length - 1];
    expect(path.isAbsolute(file)).toBe(true);
    expect(path.dirname(path.dirname(file))).toBe(os.tmpdir());
    expect(path.basename(file)).toMatch(/^(output-)?image-\d+(\.jpg|\.cr2)?$/);
    expect(options.shell).toBeUndefined();
  }
  expect(calls[1][1]).toEqual(expect.arrayContaining(['-GPSLatitude=11', '-GPSAltitude=6']));
});

it('returns a ZIP with the original names and removes its temporary folder', async () => {
  const response = await upload(['holiday photo.jpg'], false);
  expect(response.headers.get('content-type')).toContain('application/zip');
  expect(Buffer.from(await response.arrayBuffer()).includes('holiday photo.jpg')).toBe(true);
  const args = (execFileSync as jest.Mock).mock.calls[0][1];
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(existsSync(path.dirname(args[args.length - 1]))).toBe(false);
});
