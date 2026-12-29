import { useEffect, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Line, Path, Text } from 'react-native-svg';
import { COLOR, FONT, MARGIN, useAccent } from './theme';

/*
 * The X-E5 in a few lines, drawn for this app after its measurements: one unit is one millimetre. Whatever is meant on
 * a page is drawn in the accent; the rest only says where that is.
 */

const BREATH_MS = 1300;
/** Room around the body, which is 125 wide. */
const ROOM = 5;
const WIDTH = 125 + 2 * ROOM;
const LARGEST = 460;

export type CameraPart = 'switch' | 'shutter' | 'bluetooth' | 'menu' | 'film';

/** A box with round corners. */
function box(x: number, y: number, width: number, height: number, r: number): string {
  const [right, bottom] = [x + width, y + height];
  const arc = `A${r} ${r} 0 0 1`;
  return [
    `M${x + r} ${y}L${right - r} ${y}${arc} ${right} ${y + r}`,
    `L${right} ${bottom - r}${arc} ${right - r} ${bottom}`,
    `L${x + r} ${bottom}${arc} ${x} ${bottom - r}`,
    `L${x} ${y + r}${arc} ${x + r} ${y}Z`,
  ].join('');
}

interface Side {
  height: number;
  body: ReactNode;
}

const TOP: Side = {
  height: 60,
  body: (
    <>
      <Path d="M31 20L31 4C31 2.3 32.3 1 34 1L90 1C91.7 1 93 2.3 93 4L93 20" />
      <Line x1="31" y1="7" x2="93" y2="7" />
      <Path d={box(0, 20, 125, 32, 8)} />
      <Path d={box(52, 31, 20, 17, 1.5)} />
      <Path d="M55 48L55 34L69 34L69 48" />
      <Circle cx="90" cy="36" r="8.5" />
      <Circle cx="112" cy="43.5" r="8" />
    </>
  ),
};
const UNDER: Side = {
  height: 56,
  body: (
    <>
      <Path d="M31 38L31 52C31 53.7 32.3 55 34 55L90 55C91.7 55 93 53.7 93 52L93 38" />
      <Path d={box(0, 6, 125, 32, 8)} />
      <Circle cx="66" cy="22" r="3.6" />
      <Path d={box(80, 12, 37, 20, 2.5)} />
      <Line x1="94" y1="22" x2="103" y2="22" />
    </>
  ),
};
const BACK: Side = {
  height: 78,
  body: (
    <>
      <Path d="M25 9L25 6.5C25 5.7 25.7 5 26.5 5L43.5 5C44.3 5 45 5.7 45 6.5L45 9" />
      <Path d="M53 9L53 7L71 7L71 9" />
      <Path d="M82 9L82 5C82 4.2 82.7 3.5 83.5 3.5L97.5 3.5C98.3 3.5 99 4.2 99 5L99 9" />
      <Path d="M104 9L104 6C104 5.2 104.7 4.5 105.5 4.5L117.5 4.5C118.3 4.5 119 5.2 119 6L119 9" />
      <Path d={box(0, 9, 125, 64, 8)} />
      <Path d={box(7, 12.5, 15, 11, 4)} />
      <Circle cx="49" cy="18" r="2" />
      <Circle cx="59" cy="18" r="2" />
      <Circle cx="69" cy="18" r="2" />
      <Path d={box(83, 16, 11, 4, 1.5)} />
      <Path d={box(8, 27, 85, 41.5, 2.5)} />
      <Circle cx="105" cy="35" r="3.4" />
    </>
  ),
};

const PLACE: Readonly<Record<CameraPart, Side>> = {
  switch: TOP,
  shutter: TOP,
  film: TOP,
  bluetooth: UNDER,
  menu: BACK,
};

/** What is not meant stands in the same thin line as everything else. */
function quiet(part: CameraPart): ReactNode {
  switch (part) {
    case 'switch':
      return <FilmWheel />;
    case 'shutter':
      return (
        <>
          <FilmWheel />
          <Lever />
        </>
      );
    case 'film':
      return <Switch />;
    case 'bluetooth':
      return null;
    case 'menu':
      return <Circle cx="105" cy="59" r="3" />;
  }
}

function meant(part: CameraPart): ReactNode {
  switch (part) {
    case 'switch':
      return <Switch />;
    case 'shutter':
      return <Shutter />;
    case 'film':
      return <FilmWheel />;
    case 'bluetooth':
      return <Circle cx="10" cy="22" r="4" />;
    case 'menu':
      return <Circle cx="105" cy="47" r="3" />;
  }
}

const Shutter = () => <Circle cx="108" cy="27.5" r="3.4" />;
const Lever = () => (
  <>
    <Path d="M104.6 22.9L103 18.6L108.6 17.6L109.4 22" />
    <Circle cx="108" cy="27.5" r="5.8" />
  </>
);
/** The shutter button with the lever around it. */
const Switch = () => (
  <>
    <Shutter />
    <Lever />
  </>
);

/** The film dial at the back edge and the window that names the film. */
const FilmWheel = () => (
  <>
    <Circle cx="35" cy="35" r="5" />
    <Path d="M24 52L24 54.5C24 55.3 24.7 56 25.5 56L44.5 56C45.3 56 46 55.3 46 54.5L46 52" />
  </>
);

/**
 * The camera from the side that matters. `screen` stands on its display: lines of its own menu, the first of them
 * chosen.
 */
export function CameraDrawing({
  part,
  screen = [],
  waiting = false,
}: {
  part: CameraPart;
  screen?: readonly string[];
  /** Somebody has to do something at the camera now: the part breathes. */
  waiting?: boolean;
}) {
  const accent = useAccent();
  const still = useReducedMotion();
  const window = useWindowDimensions();
  const { height, body } = PLACE[part];
  const width = Math.min(window.width - 2 * (MARGIN - ROOM), LARGEST);
  const scale = width / WIDTH;
  const size = { width, height: height * scale };
  const viewBox = `${-ROOM} 0 ${WIDTH} ${height}`;
  /** Points on the screen, whatever the size of the drawing. */
  const line = 1.4 / scale;
  const pen = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

  const light = useSharedValue(1);
  useEffect(() => {
    if (!waiting || still) return;
    light.value = withRepeat(
      withTiming(0.3, { duration: BREATH_MS, easing: Easing.inOut(Easing.quad) }),
      -1,
      true,
    );
    return () => {
      cancelAnimation(light);
      light.value = 1;
    };
  }, [waiting, still, light]);
  const breath = useAnimatedStyle(() => ({ opacity: light.value }));

  return (
    <View
      style={size}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg {...size} viewBox={viewBox}>
        <G {...pen} stroke={COLOR.faint} strokeWidth={line}>
          {body}
          {quiet(part)}
        </G>
        {screen.map((text, index) => (
          <Text
            key={text}
            transform={[{ translateX: 17 }, { translateY: 40 + index * 9 }]}
            fontFamily={FONT.regular}
            fontSize={5}
            fill={index === 0 ? COLOR.chalk : COLOR.faint}
          >
            {text}
          </Text>
        ))}
        {screen.length > 0 && <Path d="M13.5 36L13.5 41" stroke={accent} strokeWidth={0.9} />}
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, breath]}>
        <Svg {...size} viewBox={viewBox}>
          <G {...pen} stroke={accent} strokeWidth={line * 1.7}>
            {meant(part)}
          </G>
        </Svg>
      </Animated.View>
    </View>
  );
}
