import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { CatalogError, catalogCall, guestToken, newPlayId } from '@/services/songCatalog';
import type { PublicSong, StreamTicket } from '../../shared/catalog';

type ActivePlay = { song: PublicSong; id: string; listened: number; remaining: number; atReport: number; local?: boolean };
const recoveryKey = 'sushify.catalog.playback';

export function useCatalogPlayer(memberId: string | undefined, onError: (message: string) => void,
  local?: { owner?: string; uri: (id: string) => string | undefined; only: boolean }) {
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const [song, setSong] = useState<PublicSong>();
  const [busy, setBusy] = useState(false);
  const active = useRef<ActivePlay | null>(null);
  const playing = useRef(false);
  const generation = useRef(0);
  const reporting = useRef<Promise<void> | null>(null);
  const foreground = useRef(true);
  const [allowance, setAllowance] = useState<{ starts: number; seconds: number }>();
  const [gate, setGate] = useState(false);
  const previousMember = useRef(memberId);
  const fail = useRef(onError);
  const member = useRef(memberId);
  useEffect(() => { fail.current = onError; member.current = memberId; }, [memberId, onError]);
  const recovering = useRef(false);

  const pause = useCallback(() => { playing.current = false; player.pause(); }, [player]);
  useEffect(() => { playing.current = status.playing && !status.isBuffering && !busy; }, [busy, status.isBuffering, status.playing, song?.id]);
  useEffect(() => {
    if (status.error) { pause(); fail.current('This audio could not be played on your device. Try another song.'); }
  }, [pause, status.error]);

  const failPlay = useCallback((error: unknown) => {
    if (error instanceof CatalogError && error.status === 403 && !member.current) {
      setGate(true);
      fail.current('Sign in with Google to keep listening.');
    } else fail.current(error instanceof Error ? error.message : 'Reconnect to keep listening.');
  }, []);

  const report = useCallback(async () => {
    const play = active.current;
    if (!play || play.local || member.current) return;
    // Serialize snapshots so a slow heartbeat cannot overwrite the final pause report.
    const reported = play.listened;
    const send = async () => {
      if (reported <= play.atReport) return;
      try {
        const snapshot = { id: play.song.id, playId: play.id, listened: reported };
        await SecureStore.setItemAsync(recoveryKey, JSON.stringify(snapshot));
        const ticket = await catalogCall<StreamTicket>({ ...snapshot, action: 'stream', reportOnly: true, guestToken: await guestToken() });
        if (active.current === play && reported >= play.atReport) {
          play.remaining = ticket.secondsLeft; play.atReport = reported;
          setAllowance({ starts: ticket.startsLeft, seconds: ticket.secondsLeft });
        }
      } catch (error) {
        if (active.current === play) { pause(); failPlay(error); }
      }
    };
    const pending = (reporting.current ?? Promise.resolve()).then(send);
    reporting.current = pending;
    await pending;
    if (reporting.current === pending) reporting.current = null;
  }, [failPlay, pause]);

  useEffect(() => {
    let then = Date.now();
    let lastReport = then;
    const tick = setInterval(() => {
      const now = Date.now();
      const elapsed = Math.max(0, Math.min(2, (now - then) / 1000));
      then = now;
      const play = active.current;
      if (!play || play.local || member.current || !playing.current) return;
      play.listened += elapsed;
      if (play.remaining - (play.listened - play.atReport) <= 0) {
        pause(); setGate(true); void report(); return;
      }
      if (now - lastReport >= 5000) { lastReport = now; void report(); }
    }, 250);
    const app = AppState.addEventListener('change', (state) => {
      foreground.current = state === 'active';
      if (!foreground.current) { ++generation.current; pause(); void report(); }
    });
    return () => { clearInterval(tick); app.remove(); pause(); void report(); };
  }, [pause, report]);

  const stop = useCallback((id?: string) => {
    if (id && active.current?.song.id !== id) return;
    ++generation.current; pause(); active.current = null;
    player.replace(null); setSong(undefined); setBusy(false);
  }, [pause, player]);
  const previousOwner = useRef(local?.owner);
  useEffect(() => {
    if (previousMember.current !== memberId || previousOwner.current !== local?.owner) {
      if (!active.current?.local || previousOwner.current !== local?.owner) stop();
      previousOwner.current = local?.owner; previousMember.current = memberId;
      setGate(false); setAllowance(undefined);
    }
  }, [memberId, local?.owner, stop]);

  async function start(next: PublicSong) {
    if (busy || recovering.current || !foreground.current) return;
    const attempt = ++generation.current;
    pause(); setBusy(true);
    try {
      const uri = local?.owner && local.uri(next.id);
      if (uri) {
        active.current = { song: next, id: next.id, listened: 0, remaining: 0, atReport: 0, local: true };
        setGate(false); player.replace(uri); setSong(next); player.play();
        return;
      }
      if (local?.only) throw new Error('This file is missing. Download the song again.');
      if (!memberId) {
        recovering.current = true;
        await report();
        const recovery = await SecureStore.getItemAsync(recoveryKey);
        if (recovery) {
          const previous = JSON.parse(recovery);
          try { await catalogCall({ ...previous, action: 'stream', reportOnly: true, guestToken: await guestToken() }); }
          catch (error) {
            if (error instanceof CatalogError && error.status === 404) await SecureStore.deleteItemAsync(recoveryKey);
            else throw error;
          }
        }
      }
      if (attempt !== generation.current) return;
      const id = newPlayId();
      const ticket = await catalogCall<StreamTicket>({ action: 'stream', id: next.id, playId: id, listened: 0, guestToken: await guestToken() });
      if (attempt !== generation.current) return;
      active.current = { song: next, id, listened: 0, remaining: ticket.secondsLeft, atReport: 0 };
      if (!memberId) await SecureStore.setItemAsync(recoveryKey, JSON.stringify({ id: next.id, playId: id, listened: 0 }));
      if (attempt !== generation.current || !foreground.current) return;
      if (!memberId) setAllowance({ starts: ticket.startsLeft, seconds: ticket.secondsLeft });
      setGate(false); player.replace(ticket.url); setSong(next); player.play();
    } catch (error) { if (attempt === generation.current) failPlay(error); }
    finally { recovering.current = false; setBusy(false); }
  }

  async function toggle() {
    if (!song || busy || !active.current || !foreground.current) return;
    if (status.didJustFinish || status.duration > 0 && status.currentTime >= status.duration) { await start(song); return; }
    if (status.playing) { pause(); void report(); }
    else if (active.current.local) {
      if (local?.owner && local.uri(song.id)) player.play();
      else { stop(); fail.current('This download is no longer available.'); }
    }
    else if (memberId || active.current.remaining > active.current.listened - active.current.atReport) {
      const play = active.current;
      const attempt = generation.current;
      const position = player.currentTime;
      setBusy(true);
      try {
        const downloaded = local?.owner && local.uri(play.song.id);
        if (downloaded) {
          player.replace(downloaded);
          play.local = true;
        } else {
          if (local?.only) throw new Error('Choose a downloaded song to listen offline.');
          const ticket = await catalogCall<StreamTicket>({ action: 'stream', id: play.song.id, playId: play.id, listened: play.listened, guestToken: await guestToken() });
          if (active.current !== play || generation.current !== attempt) return;
          play.remaining = ticket.secondsLeft; play.atReport = play.listened;
          player.replace(ticket.url);
        }
        await player.seekTo(position);
        if (active.current === play && generation.current === attempt && foreground.current) player.play();
      } catch (error) { failPlay(error); }
      finally { setBusy(false); }
    } else setGate(true);
  }
  useEffect(() => () => { ++generation.current; active.current = null; }, []);
  return { song, busy, status, start, pause, stop, toggle, allowance, gate, closeGate: () => setGate(false), seek: (seconds: number) => player.seekTo(seconds) };
}
