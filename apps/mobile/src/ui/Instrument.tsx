import { sameSettings, type RecipeSettings } from '@frs/domain';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import {
  GestureDetector,
  useCompetingGestures,
  usePanGesture,
  useTapGesture,
} from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  interpolate,
  ReduceMotion,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';
import { DialAxes, firmTick, prepareTicks, RESTS_BY_ITSELF, tick } from '../../modules/dial-touch';
import type { RowId } from '../core/describe';
import { clampIndex, DETENT } from '../core/dial';
import {
  along,
  atPoint,
  atStop,
  between,
  controlsOf,
  offsetAt,
  placeAt,
  pointText,
  stopText,
  type BandId,
  type Control,
  type PlaneId,
} from '../core/instrument';
import { fadeToLook, layOut, type Looks } from '../look/looks';
import { lookUniforms } from '../look/uniforms';
import { useStrings } from '../state/library';
import { Band, stopsOfTicks } from './Band';
import type { InstrumentSize } from './layout';
import { showLive } from './live';
import { PlaneField, reachOf } from './PlaneField';
import { Line, MAKE_ROOM, Seat } from './SettingLine';
import { MARGIN, useAccent } from './theme';
import { Voices } from './Voices';

/** How a flick runs out. Words and the many stops of a temperature lie further apart than a handful of ticks. */
const RUN_OUT = 0.9955;
const SHORT_RUN_OUT = 0.99;
/** The wheel turns by one setting for its own height and this part of the gap under it. */
const SHARE = 0.4;
/** Closer than this to a stop (points) a dial stands on it. */
const STANDING = 0.5;
/** Slower than this (points per frame) nobody sees it move. */
const CREEPING = 0.5;
/** More ticks than one in so many ms are a rattle. */
const TICK_PAUSE = 70;
/** So many looks along a band are enough: the photo mixes what lies between two of them. */
const MOST_LOOKS = 40;
/** A finger that comes down so soon (ms) after the last movement wants to stop it, and nothing else. */
const CALM = 90;
const TAP_MS = 400;
const DOUBLE_MS = 300;
/**
 * In the field of a plane both directions turn values. There only a quick flick up or down turns the wheel; on the line
 * with its name a finger always does.
 */
const FLICK_MS = 80;
const FLICK_SPEED = 400;
/** A flick that is over before it was measured well: so far (points) nobody moves a point in so short a time. */
const FLICK_WAY = 40;
/** What a finger in the field turns. It is open for a moment when it starts up or down. */
type Turns = 'open' | 'wheel' | 'point';
const MOVED = 8;
const EASY_STEP = 10;
/** What else is on the page steps back while a value turns, and comes back a moment later. */
const HUSH_MS = 180;
const RETURN_MS = 420;
const LINGER_MS = 220;
const NEEDLE = 38;
const NEEDLE_UNDER_WORDS = 8;
/** The bands nobody has asked for yet are made one after another, once the page has come to rest. */
const MAKE_READY_MS = 700;
const MAKE_NEXT_MS = 60;
const SOFTLY = { reduceMotion: ReduceMotion.Never } as const;
const NOTHING: number[] = [];
const FREE = -1;

function flicked({ velocityY, translationY }: { velocityY: number; translationY: number }): boolean {
  'worklet';
  return Math.abs(velocityY) > FLICK_SPEED || Math.abs(translationY) > FLICK_WAY;
}

const countOf = (control: Control): number => (control.kind === 'plane' ? 1 : control.count);

export interface InstrumentProps {
  settings: RecipeSettings;
  looks: Looks;
  size: InstrumentSize;
  /** 1 while a value turns: the page steps back. */
  busy: SharedValue<number>;
  /** Pushes the band aside once and lets it settle, so that everyone sees that it can be pulled. */
  invite: boolean;
  onTurned: () => void;
  /** `shown` when the photo is already there. Otherwise it fades over. */
  onSet: (settings: RecipeSettings, shown: boolean) => void;
}

/**
 * A recipe is set as on the camera, with two dials in one place: up and down goes from setting to setting, sideways
 * turns the value. Both are the system's own scrolling, as on the film dial: two transparent lists lie one in the other
 * over what is drawn, so the system decides once per touch which of them is meant, and the finger, the run-out and the
 * soft stop are one movement at the full rate of the display.
 */
export function Instrument({ settings, looks, size, busy, invite, onTurned, onSet }: InstrumentProps) {
  const t = useStrings();
  const { width } = useWindowDimensions();
  const still = useReducedMotion();
  const controls = useMemo(() => controlsOf(settings, t), [settings, t]);
  const count = controls.length;
  const step = size.spacing + size.band * SHARE;

  /** The setting at the mark. It stays there when others come or go. */
  const [chosen, setChosen] = useState<{ id: RowId; index: number }>({ id: 'film', index: 0 });
  const found = controls.findIndex((one) => one.id === chosen.id);
  const index = found < 0 ? clampIndex(chosen.index, count) : found;
  const control = controls[index];
  if (!control) throw new Error('a recipe without settings');
  if (control.id !== chosen.id || index !== chosen.index) setChosen({ id: control.id, index });
  const { id } = control;
  const place = control.kind === 'plane' ? 0 : control.place;

  // ---- What turns ------------------------------------------------------------------------------------------------

  const wheel = useAnimatedRef<Animated.ScrollView>();
  const band = useAnimatedRef<Animated.ScrollView>();
  /** Where the wheel stands: 1.4 is the second setting and almost half of the way to the third. */
  const at = useSharedValue(index);
  /** The wheel moves because someone turns it, not because settings above it came or went. */
  const wheeling = useSharedValue(false);
  const wheelMoved = useSharedValue(0);
  const owner = useSharedValue<string>(id);
  const offset = useSharedValue(0);
  const drift = useSharedValue(0);
  /** The band moves because someone wants it to. Whatever else happens to its list is only getting it in place. */
  const turning = useSharedValue(false);
  /** The stop a tap sends the band to. */
  const goal = useSharedValue(FREE);
  const held = useSharedValue(false);
  const down = useSharedValue(false);
  const ticked = useSharedValue(0);
  /** The row of looks this instrument laid out. Once someone else changes the photo, the band no longer moves it. */
  const mine = useSharedValue(-1);
  const x = useSharedValue(control.kind === 'plane' ? control.x : 0);
  const y = useSharedValue(control.kind === 'plane' ? control.y : 0);

  const [measured, setMeasured] = useState<Partial<Record<BandId, number[]>>>({});
  const measure = useCallback((band: BandId, stops: number[]) => {
    setMeasured((all) => ({ ...all, [band]: stops }));
  }, []);
  const stopsFor = (one: Control): number[] | undefined =>
    one.kind === 'plane'
      ? undefined
      : one.kind === 'ticks'
        ? stopsOfTicks(one.id, one.count)
        : measured[one.id];
  const stops = stopsFor(control) ?? NOTHING;

  /** What the values are turned from: a black-and-white film drops the colours, turning past one must not lose them. */
  const base = useRef(settings);
  const last = useRef(settings);
  useLayoutEffect(() => {
    if (!sameSettings(last.current, settings)) base.current = settings;
    last.current = settings;
  }, [settings]);
  useLayoutEffect(() => {
    base.current = last.current;
  }, [id]);

  // ---- The wheel ---------------------------------------------------------------------------------------------------

  const stood = useRef(index);
  const rows = controls.map((one) => one.id).join();
  const listed = useRef(rows);
  useLayoutEffect(() => {
    // Only settings that came or went move it from here. Otherwise the wheel may be further on than the page by now.
    if (listed.current === rows) return;
    listed.current = rows;
    if (stood.current === index) return;
    stood.current = index;
    scheduleOnUI(() => {
      'worklet';
      wheeling.value = false;
      at.value = withTiming(index, MAKE_ROOM);
    });
    wheel.current?.scrollTo({ y: index * step, animated: false });
  }, [rows, index, step, at, wheel, wheeling]);
  const turnTo = useCallback(
    (next: number, feel: boolean): void => {
      const one = controls[next];
      if (!one) return;
      stood.current = next;
      setChosen({ id: one.id, index: next });
      if (feel) tick();
    },
    [controls],
  );
  useAnimatedReaction(
    () => clampIndex(Math.round(at.value), count),
    (now, before) => {
      if (before === null || now === before) return;
      const time = Date.now();
      const feel = time - ticked.value >= TICK_PAUSE;
      if (feel) ticked.value = time;
      scheduleOnRN(turnTo, now, feel);
    },
    [count, turnTo],
  );

  // ---- The value ---------------------------------------------------------------------------------------------------

  /** Where the list of the band stands when nobody touches it. */
  const own = useRef<{ id: RowId; place: number; stops: number[] }>(undefined);
  useLayoutEffect(() => {
    const before = own.current;
    if (before?.id === id && before.place === place && before.stops === stops) return;
    own.current = { id, place, stops };
    const rest = offsetAt(stops, place);
    const moves = before?.id === id && before.stops === stops;
    scheduleOnUI(() => {
      'worklet';
      turning.value = false;
      goal.value = FREE;
      owner.value = id;
      offset.value = moves ? withTiming(rest, MAKE_ROOM) : rest;
    });
    band.current?.scrollTo({ x: rest, animated: false });
  }, [id, place, stops, band, owner, offset, turning, goal]);
  const point = control.kind === 'plane' ? control : undefined;
  const [pointX, pointY] = [point?.x ?? 0, point?.y ?? 0];
  const pointOf = useRef<RowId>(undefined);
  useLayoutEffect(() => {
    if (!point) return;
    const moves = pointOf.current === id;
    pointOf.current = id;
    x.value = moves ? withSpring(pointX, DETENT) : pointX;
    y.value = moves ? withSpring(pointY, DETENT) : pointY;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only its place counts
  }, [id, pointX, pointY]);

  const stride = Math.ceil(countOf(control) / MOST_LOOKS);
  /** The photo takes this band: from now on it shows whatever stands under the mark. */
  const grab = useCallback((): void => {
    prepareTicks();
    if (id === 'shift' || id === 'tint') return;
    const table = along(base.current, id, stride).map(lookUniforms);
    scheduleOnUI(() => {
      'worklet';
      layOut(looks, table, placeAt(stops, offset.value) / stride);
      mine.value = looks.row.value;
    });
  }, [id, stride, stops, looks, offset, mine]);

  const take = useCallback(
    (from: BandId, stop: number): void => {
      const next = atStop(base.current, from, stop);
      if (own.current?.id === from) own.current = { ...own.current, place: stop };
      showLive(undefined);
      if (sameSettings(next, last.current)) return;
      last.current = next;
      onSet(next, true);
    },
    [onSet],
  );
  const turned = useCallback(
    (from: BandId, stop: number, zero: boolean): void => {
      if (zero) firmTick();
      else tick();
      showLive(stopText(from, stop, t));
    },
    [t],
  );
  const sayStop = useCallback(
    (from: BandId, stop: number): void => {
      showLive(stopText(from, stop, t));
    },
    [t],
  );
  const zero = control.kind === 'plane' ? 0 : control.zero;
  const firm = control.kind === 'ticks';
  useAnimatedReaction(
    () =>
      turning.value && owner.value === id && stops.length > 0
        ? clampIndex(Math.round(placeAt(stops, offset.value)), stops.length)
        : -1,
    (now, before) => {
      if (before === null || before < 0 || now < 0 || now === before || id === 'shift' || id === 'tint')
        return;
      const time = Date.now();
      const special = firm && now === zero;
      if (!special && time - ticked.value < TICK_PAUSE) {
        scheduleOnRN(sayStop, id, now);
        return;
      }
      ticked.value = time;
      scheduleOnRN(turned, id, now, special);
    },
    [id, stops, zero, firm, turned],
  );

  const release = (): void => {
    'worklet';
    busy.value = withDelay(LINGER_MS, withTiming(0, { duration: RETURN_MS, ...SOFTLY }), ReduceMotion.Never);
  };
  const nearest = (pulled: number): number => {
    'worklet';
    return clampIndex(Math.round(placeAt(stops, pulled)), stops.length);
  };
  /** The band has come to a stop, and the recipe takes its value. */
  const arrive = (pulled: number): boolean => {
    'worklet';
    const stop = nearest(pulled);
    if (Math.abs((stops[stop] ?? 0) - pulled) > STANDING) return false;
    // A tap has only just sent it off.
    if (goal.value !== FREE && goal.value !== stop) return false;
    turning.value = false;
    goal.value = FREE;
    offset.value = stops[stop] ?? 0;
    release();
    if (id !== 'shift' && id !== 'tint') scheduleOnRN(take, id, stop);
    return true;
  };
  const lead = (stop: number): void => {
    'worklet';
    const inside = clampIndex(stop, stops.length);
    const to = stops[inside] ?? 0;
    if (Math.abs(to - offset.value) < STANDING) return;
    turning.value = true;
    goal.value = inside;
    scrollTo(band, to, 0, true);
  };
  const pull = useAnimatedScrollHandler(
    {
      onScroll: ({ contentOffset }) => {
        if (!turning.value) return;
        const moved = Math.abs(contentOffset.x - offset.value);
        offset.value = contentOffset.x;
        if (mine.value === looks.row.value)
          looks.position.value = Math.max(0, placeAt(stops, contentOffset.x)) / stride;
        // The last event of a movement does not always come.
        if (!held.value && !down.value && moved < CREEPING) arrive(contentOffset.x);
      },
      onBeginDrag: () => {
        cancelAnimation(drift);
        drift.value = 0;
        held.value = true;
        turning.value = true;
        goal.value = FREE;
        busy.value = withTiming(1, { duration: HUSH_MS, ...SOFTLY });
        scheduleOnRN(onTurned);
      },
      onEndDrag: ({ contentOffset, velocity }) => {
        held.value = false;
        if (!velocity || Math.abs(velocity.x) < 0.01) arrive(contentOffset.x);
      },
      onMomentumEnd: ({ contentOffset }) => {
        if (!turning.value || held.value || arrive(contentOffset.x) || RESTS_BY_ITSELF) return;
        lead(nearest(contentOffset.x));
      },
    },
    [id, stops, stride, looks, take, onTurned],
  );
  const scroll = useAnimatedScrollHandler(
    {
      onScroll: ({ contentOffset }) => {
        if (!wheeling.value) return;
        at.value = contentOffset.y / step;
        wheelMoved.value = Date.now();
      },
      onBeginDrag: () => {
        wheeling.value = true;
        cancelAnimation(drift);
        drift.value = 0;
        if (!turning.value) return;
        // The value is still running out: it takes the stop it is next to.
        const to = stops[nearest(offset.value)] ?? 0;
        goal.value = FREE;
        arrive(to);
        scrollTo(band, to, 0, false);
      },
      onMomentumEnd: ({ contentOffset }) => {
        if (RESTS_BY_ITSELF) return;
        const next = clampIndex(Math.round(contentOffset.y / step), count);
        if (Math.abs(contentOffset.y - next * step) > STANDING) scrollTo(wheel, 0, next * step, true);
      },
    },
    [id, step, count, stops, take],
  );

  // ---- Taps --------------------------------------------------------------------------------------------------------

  const single = control.kind === 'plane';
  const home = useCallback((): void => {
    if (id !== 'shift' && id !== 'tint') return;
    firmTick();
    onSet(atPoint(base.current, id, 0, 0), false);
  }, [id, onSet]);

  const began = useSharedValue(0);
  const calm = useSharedValue(true);
  const tapped = useSharedValue(0);
  const bandTop = size.chosen + size.spacing / 2;
  const turnBy = (by: number): void => {
    'worklet';
    wheeling.value = true;
    scrollTo(wheel, 0, clampIndex(Math.round(at.value) + by, count) * step, true);
  };
  const tap = useTapGesture({
    maxDuration: 60_000,
    maxDistance: 10,
    onBegin: () => {
      'worklet';
      down.value = true;
      began.value = Date.now();
      calm.value = !turning.value && Date.now() - wheelMoved.value > CALM;
    },
    onActivate: ({ x: left, y: top }) => {
      'worklet';
      const now = Date.now();
      if (!calm.value || now - began.value > TAP_MS) return;
      if (single) {
        // The line above a plane. Its field has its own taps.
        if (now - tapped.value < DOUBLE_MS) scheduleOnRN(home);
        tapped.value = now;
      } else if (top < bandTop - size.spacing) {
        turnBy(top < bandTop - size.spacing - size.beyond && size.strengths[1] > 0 ? -2 : -1);
      } else if (top < bandTop) {
        if (now - tapped.value < DOUBLE_MS) {
          tapped.value = 0;
          lead(zero);
        } else tapped.value = now;
      } else if (top < bandTop + size.band) {
        const beside = left - width / 2;
        if (Math.abs(beside) < 12) return;
        // A word that is tapped comes to the mark; on a scale it is one step.
        const here = nearest(offset.value);
        const there = firm ? here + Math.sign(beside) : nearest(offset.value + beside);
        lead(there === here ? here + Math.sign(beside) : there);
      } else {
        turnBy(top > bandTop + size.band + size.spacing && size.strengths[1] > 0 ? 2 : 1);
      }
    },
    onFinalize: () => {
      'worklet';
      down.value = false;
    },
  });

  // ---- A plane -----------------------------------------------------------------------------------------------------

  const plane: PlaneId = id === 'tint' ? 'tint' : 'shift';
  const steps = point?.range.max ?? 1;
  const planeHeight = size.height - size.lifted - size.spacing / 2;
  /** The point goes its own way beside the finger: so far (points) for one step that nobody has to aim. */
  const perStep = Math.max(EASY_STEP, reachOf(planeHeight) / steps);
  const pointed = useCallback(
    (left: number, up: number, zeroed: boolean): void => {
      if (zeroed) firmTick();
      else tick();
      showLive(pointText(plane, left, up, t));
      fadeToLook(looks, atPoint(base.current, plane, left, up));
    },
    [plane, looks, t],
  );
  const takePoint = useCallback(
    (left: number, up: number): void => {
      const next = atPoint(base.current, plane, left, up);
      showLive(undefined);
      if (sameSettings(next, last.current)) return;
      last.current = next;
      onSet(next, true);
    },
    [plane, onSet],
  );
  const start = useSharedValue({ x: 0, y: 0, left: 0, top: 0, wheel: 0, time: 0, turns: 'open' as Turns });
  const begin = (left: number, top: number, turns: Turns): void => {
    'worklet';
    start.value = { x: x.value, y: y.value, left, top, wheel: at.value * step, time: Date.now(), turns };
    if (turns === 'wheel') wheeling.value = true;
    if (turns !== 'point') return;
    busy.value = withTiming(1, { duration: HUSH_MS, ...SOFTLY });
    scheduleOnRN(onTurned);
  };
  const pan = usePanGesture({
    minDistance: MOVED,
    onBegin: () => {
      'worklet';
      began.value = Date.now();
      scheduleOnRN(prepareTicks);
    },
    onActivate: (event) => {
      'worklet';
      const upright = Math.abs(event.translationY) > 1.5 * Math.abs(event.translationX);
      cancelAnimation(x);
      cancelAnimation(y);
      begin(
        event.translationX,
        event.translationY,
        !upright ? 'point' : began.value - wheelMoved.value < CALM ? 'wheel' : 'open',
      );
    },
    onUpdate: (event) => {
      'worklet';
      if (start.value.turns === 'open') {
        if (Date.now() - start.value.time < FLICK_MS) return;
        begin(event.translationX, event.translationY, flicked(event) ? 'wheel' : 'point');
      }
      const { x: fromX, y: fromY, left, top, wheel: fromWheel, turns } = start.value;
      if (turns === 'wheel') {
        scrollTo(wheel, 0, fromWheel - (event.translationY - top), false);
        return;
      }
      const inside = (value: number): number => Math.min(steps, Math.max(-steps, value));
      const [wasX, wasY] = [Math.round(x.value), Math.round(y.value)];
      x.value = inside(fromX + (event.translationX - left) / perStep);
      y.value = inside(fromY - (event.translationY - top) / perStep);
      const [nowX, nowY] = [Math.round(x.value), Math.round(y.value)];
      if (nowX === wasX && nowY === wasY) return;
      scheduleOnRN(pointed, nowX, nowY, (nowX === 0 && wasX !== 0) || (nowY === 0 && wasY !== 0));
    },
    onDeactivate: (event) => {
      'worklet';
      // Gone before it was clear what it wanted: a flick, or a nudge for the point.
      if (start.value.turns === 'open' && !flicked(event)) {
        begin(0, 0, 'point');
        const up = Math.min(steps, Math.max(-steps, Math.round(y.value) - Math.sign(event.translationY)));
        y.value = up;
        scheduleOnRN(pointed, Math.round(x.value), up, up === 0);
      }
      if (start.value.turns !== 'point') {
        wheeling.value = true;
        const far = Math.round(at.value - (event.velocityY * 0.16) / step);
        const from = Math.round(start.value.wheel / step);
        // A flick always leads on, however short it was.
        const to = far === from ? from - Math.sign(event.translationY) : far;
        scrollTo(wheel, 0, clampIndex(to, count) * step, true);
        return;
      }
      const [toX, toY] = [Math.round(x.value), Math.round(y.value)];
      x.value = withSpring(toX, DETENT);
      y.value = withSpring(toY, DETENT);
      release();
      scheduleOnRN(takePoint, toX, toY);
    },
  });
  const homeTap = useTapGesture({
    numberOfTaps: 2,
    maxDelay: DOUBLE_MS,
    onActivate: () => {
      'worklet';
      scheduleOnRN(home);
    },
  });

  const onPlane = useCompetingGestures(pan, homeTap);

  // ---- Without seeing ----------------------------------------------------------------------------------------------

  /** One step of a setting, for VoiceOver. The wheel comes along. */
  const adjust = useCallback(
    (row: number, by: 1 | -1, upright = false): void => {
      const one = controls[row];
      if (!one) return;
      if (row !== stood.current) {
        base.current = last.current;
        turnTo(row, false);
        scheduleOnUI(() => {
          'worklet';
          at.value = row;
        });
        wheel.current?.scrollTo({ y: row * step, animated: false });
      }
      let next: RecipeSettings;
      if (one.kind === 'plane') {
        const inside = (value: number): number =>
          Math.min(one.range.max, Math.max(one.range.min, value + by));
        next = atPoint(
          base.current,
          one.id,
          upright ? one.x : inside(one.x),
          upright ? inside(one.y) : one.y,
        );
      } else next = atStop(base.current, one.id, clampIndex(Math.round(one.place) + by, one.count));
      if (sameSettings(next, last.current)) return;
      last.current = next;
      onSet(next, false);
    },
    [controls, step, wheel, at, turnTo, onSet],
  );

  // ---- The first time ----------------------------------------------------------------------------------------------

  useEffect(() => {
    if (!invite || still || stops.length < 2) return;
    const soft = Easing.inOut(Easing.sin);
    drift.value = withDelay(
      900,
      withSequence(
        withTiming(30, { duration: 620, easing: soft }),
        withTiming(0, { duration: 780, easing: soft }),
      ),
    );
    return () => {
      cancelAnimation(drift);
      drift.value = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is there
  }, [invite, still, stops.length > 1]);

  // ---- What is seen ------------------------------------------------------------------------------------------------

  /** Once made, a band stays: turning the wheel makes nothing new. */
  const [made, setMade] = useState<readonly RowId[]>([id]);
  const wanted = controls.slice(Math.max(0, index - 1), index + 2).map((one) => one.id);
  const missing = wanted.filter((one) => !made.includes(one));
  const [resting, setResting] = useState(false);
  if (missing.length > 0 && resting) setMade([...made, ...missing]);
  useEffect(() => {
    const later = setTimeout(
      () => {
        setResting(true);
        const next = controls.find((one) => !made.includes(one.id));
        if (next) setMade([...made, next.id]);
      },
      resting ? MAKE_NEXT_MS : MAKE_READY_MS,
    );
    return () => {
      clearTimeout(later);
    };
  }, [made, controls, resting]);

  const planes = useMemo(() => controls.map((one) => (one.kind === 'plane' ? 1 : 0)), [controls]);
  /** 1 on a plane, which has the whole place for itself. */
  const alone = useDerivedValue(() => between(planes, at.value));
  const needles = useMemo(
    () =>
      controls.map((one) => (one.kind === 'ticks' ? NEEDLE : one.kind === 'words' ? NEEDLE_UNDER_WORDS : 0)),
    [controls],
  );
  const lift = useDerivedValue(() => alone.value * (size.chosen - size.lifted));
  const mark = useAnimatedStyle(() => ({ transform: [{ translateY: -lift.value }] }));
  const needle = useAnimatedStyle(() => {
    const tall = between(needles, at.value);
    // It stands in the middle of the ticks, and right under a word.
    const under = interpolate(tall, [NEEDLE_UNDER_WORDS, NEEDLE], [1, 0], 'clamp');
    return {
      opacity: 1 - alone.value,
      transform: [
        { translateY: under * (size.band / 2 - NEEDLE_UNDER_WORDS / 2 - 1) },
        { scaleY: Math.max(0.01, tall) / NEEDLE },
      ],
    };
  });
  const accent = useAccent();
  const placeOfPlane = useMemo(() => ({ top: size.lifted + size.spacing / 2 }), [size]);
  const placeOfBand = useMemo(() => ({ top: bandTop, height: size.band }), [bandTop, size]);

  return (
    <View style={{ height: size.height }}>
      <Voices controls={controls} index={index} size={size} onAdjust={adjust} />
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        {controls.map((one, row) => (
          <Line
            key={one.id}
            label={one.label}
            value={one.value}
            touched={one.touched}
            kind={one.kind}
            index={row}
            chosen={row === index}
            at={at}
            alone={alone}
            lift={lift}
            busy={busy}
            size={size}
            width={width}
          />
        ))}
        {controls.map(
          (one, row) =>
            made.includes(one.id) && (
              <Seat
                key={one.id}
                index={row}
                at={at}
                style={one.kind === 'plane' ? placeOfPlane : placeOfBand}
              >
                {one.kind === 'plane' ? (
                  <PlaneField
                    id={one.id}
                    restX={one.x}
                    restY={one.y}
                    owner={owner}
                    x={x}
                    y={y}
                    steps={one.range.max}
                    width={width}
                    height={planeHeight}
                    letters={size.grown}
                  />
                ) : (
                  <Band
                    id={one.id}
                    kind={one.kind}
                    stops={stopsFor(one)}
                    place={one.place}
                    owner={owner}
                    offset={offset}
                    drift={drift}
                    height={size.band}
                    width={width}
                    letters={size.letters}
                    onStops={measure}
                  />
                )}
              </Seat>
            ),
        )}
        <Animated.View
          style={[
            styles.mark,
            { backgroundColor: accent, height: size.letters, top: size.chosen - size.letters / 2 },
            mark,
          ]}
        />
        <Animated.View
          style={[
            styles.needle,
            { backgroundColor: accent, left: width / 2 - 1.25, top: bandTop + (size.band - NEEDLE) / 2 },
            needle,
          ]}
        />
      </View>
      <GestureDetector gesture={tap}>
        <View style={StyleSheet.absoluteFill} collapsable={false}>
          <DialAxes style={styles.whole}>
            <Animated.ScrollView
              ref={wheel}
              onScroll={scroll}
              onTouchStart={grab}
              scrollEventThrottle={1}
              contentContainerStyle={{ height: size.height + (count - 1) * step }}
              contentInsetAdjustmentBehavior="never"
              snapToInterval={step}
              decelerationRate={RUN_OUT}
              directionalLockEnabled
              showsVerticalScrollIndicator={false}
              scrollsToTop={false}
              accessible={false}
              style={styles.whole}
            >
              <Animated.ScrollView
                ref={band}
                horizontal
                onScroll={pull}
                scrollEventThrottle={1}
                contentContainerStyle={{ width: width + (stops.at(-1) ?? 0) }}
                contentInsetAdjustmentBehavior="never"
                snapToOffsets={stops.length > 0 ? stops : undefined}
                decelerationRate={firm && id !== 'kelvin' ? SHORT_RUN_OUT : RUN_OUT}
                directionalLockEnabled
                showsHorizontalScrollIndicator={false}
                scrollsToTop={false}
                accessible={false}
                style={styles.whole}
              />
            </Animated.ScrollView>
          </DialAxes>
        </View>
      </GestureDetector>
      {point && (
        <GestureDetector gesture={onPlane}>
          <View style={[styles.field, placeOfPlane]} collapsable={false} />
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  whole: { flex: 1 },
  field: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  mark: { position: 'absolute', left: MARGIN - 3, width: 2.5 },
  needle: { position: 'absolute', width: 2.5, height: NEEDLE },
});
