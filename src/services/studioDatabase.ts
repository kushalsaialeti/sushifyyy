import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { AudioTake } from '@/services/AudioEngine';
import type { ExportResult } from '@/services/Exporter';
import { defaultMedia, type ProjectMedia, type KaraokeMix, type VideoTake } from '@/services/projectMedia';
import type { EditorHistory } from '@/services/vocalEditor';
import { initialStudioData, type Project, type StudioData, type StudioExport, useCreatorStudio } from '@/store/creatorStudio';

import { discardKaraokeCopy } from './karaokeFiles';

const schema = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, status TEXT NOT NULL, media TEXT NOT NULL,
    duration_ms INTEGER NOT NULL, reached_step TEXT NOT NULL, created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL, date_label TEXT NOT NULL, seed INTEGER NOT NULL, sort_order INTEGER NOT NULL,
    export_kind TEXT, export_settings_json TEXT
  );
  CREATE TABLE takes (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    path TEXT, sample_rate INTEGER, duration_ms INTEGER NOT NULL, peaks_json TEXT NOT NULL, noise TEXT NOT NULL
  );
  CREATE TABLE effects (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, json TEXT NOT NULL, history_json TEXT NOT NULL
  );
  CREATE TABLE karaoke (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL, path TEXT NOT NULL, included INTEGER NOT NULL, offset_ms REAL NOT NULL, trim_ms REAL NOT NULL, gains TEXT NOT NULL
  );
  CREATE TABLE videos (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE, path TEXT,
    offset_ms INTEGER NOT NULL, trim_ms INTEGER NOT NULL, duration_ms INTEGER NOT NULL, facing TEXT NOT NULL
  );
  CREATE TABLE exports (
    id TEXT PRIMARY KEY, project_id TEXT REFERENCES projects(id) ON DELETE SET NULL, uri TEXT,
    format TEXT NOT NULL, format_details TEXT NOT NULL, size TEXT NOT NULL, duration_ms INTEGER NOT NULL,
    created_at INTEGER NOT NULL, date_label TEXT NOT NULL, location TEXT NOT NULL, sort_order INTEGER NOT NULL, name TEXT NOT NULL
  );
  CREATE TABLE preferences (id INTEGER PRIMARY KEY CHECK (id = 1), json TEXT NOT NULL, cache_mb INTEGER NOT NULL);
  PRAGMA user_version = 1;
`;

type ProjectRow = {
  id: string; name: string; status: Project['status']; media: Project['media']; duration_ms: number;
  reached_step: Project['reachedStep']; date_label: string; seed: number;
  export_kind: ProjectMedia['exportKind'] | null; export_settings_json: string | null;
};
type TakeRow = { project_id: string; duration_ms: number; peaks_json: string; noise: AudioTake['noise'] };
type KaraokeRow = { project_id: string; name: string; path: string; included: number; offset_ms: number; trim_ms: number; gains: string };
type VideoRow = { project_id: string; offset_ms: number; trim_ms: number; duration_ms: number; facing: VideoTake['facing'] };
type ExportRow = {
  id: string; project_id: string | null; uri: string | null; format: StudioExport['fmtShort']; format_details: string;
  duration_ms: number; date_label: string; size: string; location: string; name: string;
};

function readStudio(db: SQLiteDatabase): StudioData {
  const data = initialStudioData();
  for (const row of db.getAllSync<ProjectRow>('SELECT * FROM projects ORDER BY sort_order')) {
    data.projects.push({
      id: row.id, name: row.name, status: row.status, media: row.media, dur: row.duration_ms / 1000,
      reachedStep: row.reached_step, date: row.date_label, seed: row.seed,
    });
    if (row.export_kind || row.export_settings_json) {
      data.projectMedia[row.id] = {
        ...defaultMedia, exportKind: row.export_kind ?? defaultMedia.exportKind,
        exportSettings: row.export_settings_json ? JSON.parse(row.export_settings_json) : undefined,
      };
    }
  }
  for (const row of db.getAllSync<TakeRow>('SELECT * FROM takes')) {
    data.takes[row.project_id] = { duration: row.duration_ms / 1000, peaks: JSON.parse(row.peaks_json), noise: row.noise };
  }
  for (const row of db.getAllSync<{ project_id: string; history_json: string }>('SELECT project_id, history_json FROM effects')) {
    data.editorHistories[row.project_id] = JSON.parse(row.history_json) as EditorHistory;
  }
  for (const row of db.getAllSync<KaraokeRow>('SELECT * FROM karaoke')) {
    data.projectMedia[row.project_id] = {
      ...(data.projectMedia[row.project_id] ?? defaultMedia),
      karaoke: { name: row.name, localUri: row.path }, includeKaraoke: row.included === 1,
      mix: { ...JSON.parse(row.gains) as KaraokeMix, offsetSeconds: row.offset_ms / 1000, introSeconds: row.trim_ms / 1000 },
    };
  }
  for (const row of db.getAllSync<VideoRow>('SELECT * FROM videos')) {
    data.projectMedia[row.project_id] = {
      ...(data.projectMedia[row.project_id] ?? defaultMedia),
      video: { duration: row.duration_ms / 1000, facing: row.facing },
      sync: { offsetMs: row.offset_ms, trimSeconds: row.trim_ms / 1000 },
    };
  }
  data.exports = db.getAllSync<ExportRow>('SELECT * FROM exports ORDER BY sort_order').map((row) => {
    const result: ExportResult = row.uri ? { kind: 'saved', uri: row.uri } : { kind: 'simulated' };
    return {
      id: row.id, projectId: row.project_id ?? undefined, result, name: row.name,
      fmt: row.format_details, fmtShort: row.format, dur: row.duration_ms / 1000,
      date: row.date_label, size: row.size, loc: row.location,
    };
  });
  const prefs = db.getFirstSync<{ json: string; cache_mb: number }>('SELECT json, cache_mb FROM preferences WHERE id = 1');
  if (prefs) {
    data.preferences = { ...data.preferences, ...JSON.parse(prefs.json) };
    data.cacheMB = prefs.cache_mb;
  }
  return data;
}

function saveStudio(db: SQLiteDatabase, data: StudioData, saved: StudioData) {
  const now = Date.now();
  const previousProjects = new Map(saved.projects.map((project, index) => [project.id, { project, index }]));
  const currentIds = new Set(data.projects.map((project) => project.id));
  db.withTransactionSync(() => {
    for (const { id } of saved.projects) {
      if (!currentIds.has(id)) db.runSync('DELETE FROM projects WHERE id = ?', id);
    }
    data.projects.forEach((project, index) => {
      const { id, name, status, media, dur, date, seed, reachedStep } = project;
      const previous = previousProjects.get(id);
      const projectMedia = data.projectMedia[id];
      const oldMedia = saved.projectMedia[id];
      const take = data.takes[id];
      const history = data.editorHistories[id];
      if (previous?.project !== project || previous?.index !== index || projectMedia !== oldMedia) {
        db.runSync(`INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name = excluded.name, status = excluded.status, media = excluded.media,
          duration_ms = excluded.duration_ms, reached_step = excluded.reached_step, updated_at = excluded.updated_at,
          date_label = excluded.date_label, seed = excluded.seed, sort_order = excluded.sort_order,
          export_kind = excluded.export_kind, export_settings_json = excluded.export_settings_json`,
        id, name, status, media, Math.round(dur * 1000), reachedStep, now, now, date, seed, index, projectMedia?.exportKind ?? null,
        projectMedia?.exportSettings ? JSON.stringify(projectMedia.exportSettings) : null);
      }
      if (take && take !== saved.takes[id]) {
        db.runSync('INSERT OR REPLACE INTO takes VALUES (?, NULL, NULL, ?, ?, ?)',
          id, Math.round(take.duration * 1000), JSON.stringify(take.peaks), take.noise);
      }
      if (history && history !== saved.editorHistories[id]) {
        db.runSync('INSERT OR REPLACE INTO effects VALUES (?, ?, ?)', id, JSON.stringify(history.snapshots[history.index]), JSON.stringify(history));
      }
      if (projectMedia !== oldMedia) {
        if (projectMedia?.karaoke) {
          const { karaoke, mix, includeKaraoke } = projectMedia;
          db.runSync('INSERT OR REPLACE INTO karaoke VALUES (?, ?, ?, ?, ?, ?, ?)',
            id, karaoke.name, karaoke.localUri, Number(includeKaraoke), mix.offsetSeconds * 1000, mix.introSeconds * 1000, JSON.stringify(mix));
        } else if (oldMedia?.karaoke) db.runSync('DELETE FROM karaoke WHERE project_id = ?', id);
        if (projectMedia?.video) {
          const { video, sync } = projectMedia;
          db.runSync('INSERT OR REPLACE INTO videos VALUES (?, NULL, ?, ?, ?, ?)',
            id, sync.offsetMs, Math.round(sync.trimSeconds * 1000), Math.round(video.duration * 1000), video.facing);
        } else if (oldMedia?.video) db.runSync('DELETE FROM videos WHERE project_id = ?', id);
      }
    });
    if (data.exports !== saved.exports) {
      data.exports.forEach((item, index) => {
        db.runSync(`INSERT INTO exports VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET sort_order = excluded.sort_order, project_id = excluded.project_id`,
        item.id, item.projectId && currentIds.has(item.projectId) ? item.projectId : null,
        item.result.kind === 'saved' ? item.result.uri : null, item.fmtShort, item.fmt, item.size,
        Math.round(item.dur * 1000), now, item.date, item.loc, index, item.name);
      });
    }
    if (data.preferences !== saved.preferences || data.cacheMB !== saved.cacheMB) {
      db.runSync('INSERT OR REPLACE INTO preferences VALUES (1, ?, ?)', JSON.stringify(data.preferences), data.cacheMB);
    }
  });
}

export function openStudio(owner: string, demo: boolean, onWriteError: (failed: boolean) => void) {
  if (!/^[a-zA-Z0-9-]+$/.test(owner)) throw new Error('Invalid local studio identifier');
  const db = openDatabaseSync(`studio-${owner}.db`);
  try {
    db.execSync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    const version = db.getFirstSync<{ user_version: number }>('PRAGMA user_version')?.user_version;
    if (version === 0) {
      db.withTransactionSync(() => {
        db.execSync(schema);
      });
    } else if (version !== 1) {
      throw new Error('Unsupported local studio version');
    }
    if (demo && !db.getFirstSync('SELECT id FROM preferences WHERE id = 1')) {
      saveStudio(db, initialStudioData(true), initialStudioData());
    }
    let saved = readStudio(db);
    let failed = false;
    useCreatorStudio.setState({ ...saved, activeExport: null, headphones: true, filter: 'all' });
    function flush(data = useCreatorStudio.getState()) {
      if (data.projects === saved.projects && data.exports === saved.exports && data.takes === saved.takes
        && data.editorHistories === saved.editorHistories && data.projectMedia === saved.projectMedia
        && data.preferences === saved.preferences && data.cacheMB === saved.cacheMB) return true;
      try {
        saveStudio(db, data, saved);
      } catch {
        if (!failed) onWriteError(true);
        failed = true;
        return false;
      }
      const oldMedia = saved.projectMedia;
      saved = data;
      if (failed) onWriteError(false);
      failed = false;
      if (oldMedia !== data.projectMedia) {
        const references = new Set(Object.values(data.projectMedia).map((media) => media.karaoke?.localUri));
        for (const { karaoke } of Object.values(oldMedia)) {
          if (karaoke && !references.has(karaoke.localUri)) discardKaraokeCopy(karaoke.localUri, owner);
        }
      }
      return true;
    }
    const unsubscribe = useCreatorStudio.subscribe(flush);
    return {
      flush,
      close() {
        flush();
        unsubscribe();
        db.closeSync();
      },
    };
  } catch (error) {
    db.closeSync();
    throw error;
  }
}
