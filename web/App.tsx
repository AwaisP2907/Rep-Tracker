/**
 * MODULAR Rep Tracker — Root (Web Shell)
 *
 * Layout: persistent sidebar (220px) + main column (TopBar + full-width content).
 * Navigation is handled via useState<AppView> — no React Navigation.
 * Typography and spacing scale with viewport via useResponsive().
 */

import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ScrollView } from 'react-native';
import {
  useFonts,
  Orbitron_400Regular,
  Orbitron_700Bold,
} from '@expo-google-fonts/orbitron';
import {
  Rajdhani_400Regular,
  Rajdhani_600SemiBold,
} from '@expo-google-fonts/rajdhani';
import { IBMPlexMono_400Regular } from '@expo-google-fonts/ibm-plex-mono';

import { HomeScreen }           from './src/screens/HomeScreen';
import { ExerciseSelectScreen } from './src/screens/ExerciseSelectScreen';
import { ActiveSetScreen }      from './src/screens/ActiveSetScreen';
import { SetSummaryScreen }     from './src/screens/SetSummaryScreen';
import { WorkoutSummaryScreen } from './src/screens/WorkoutSummaryScreen';
import { HistoryScreen }        from './src/screens/HistoryScreen';

import { useBluetooth }         from './src/hooks/useBluetooth';
import type { ConnectionStatus } from './src/hooks/useBluetooth';
import { useWorkoutState }      from './src/hooks/useWorkoutState';
import type { ExerciseKey }     from './src/lib/exercises';
import { colors, fonts }        from './src/theme';
import { useResponsive }        from './src/theme/responsive';

// ── View type ────────────────────────────────────────────────────────
export type AppView =
  | 'dashboard'
  | 'exerciseSelect'
  | 'activeSet'
  | 'setSummary'
  | 'workoutSummary'
  | 'history';

// ── Sidebar ──────────────────────────────────────────────────────────
function Sidebar({
  activeView,
  onNavigate,
  bleStatus,
  onConnect,
}: {
  activeView: AppView;
  onNavigate: (v: AppView) => void;
  bleStatus: ConnectionStatus;
  onConnect: () => void;
}) {
  const r = useResponsive();

  const navItems: Array<{ label: string; view: AppView }> = [
    { label: 'Dashboard',   view: 'dashboard' },
    { label: 'New Workout', view: 'exerciseSelect' },
    { label: 'History',     view: 'history' },
  ];

  return (
    <View style={[sidebar.root, { width: r.sidebar }]}>
      {/* Brand */}
      <View style={sidebar.brand}>
        <Text style={[sidebar.brandName, { fontSize: r.fs.section }]}>REPTRACK</Text>
        <Text style={[sidebar.brandSub,  { fontSize: r.fs.caption - 2 }]}>v1 · ESP32</Text>
      </View>

      {/* Nav */}
      <View style={sidebar.nav}>
        {navItems.map(item => {
          const active = activeView === item.view;
          return (
            <TouchableOpacity
              key={item.view}
              style={[sidebar.navItem, { paddingVertical: r.sp.sm }, active && sidebar.navItemActive]}
              onPress={() => onNavigate(item.view)}
              activeOpacity={0.7}
            >
              <Text style={[sidebar.navText, { fontSize: r.fs.body }, active && sidebar.navTextActive]}>
                {item.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Connect button */}
      <View style={sidebar.connectWrap}>
        {bleStatus === 'connected' ? null : bleStatus === 'connecting' ? (
          <View style={sidebar.connectingLabel}>
            <Text style={[sidebar.connectingText, { fontSize: r.fs.caption }]}>CONNECTING…</Text>
          </View>
        ) : (
          <TouchableOpacity style={[sidebar.connectBtn, { paddingVertical: r.sp.sm }]} onPress={onConnect} activeOpacity={0.7}>
            <Text style={[sidebar.connectBtnText, { fontSize: r.fs.caption }]}>CONNECT</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Footer */}
      <View style={sidebar.footer}>
        <View style={[
          sidebar.statusDot,
          bleStatus === 'connected'  && sidebar.statusDotGreen,
          bleStatus === 'connecting' && sidebar.statusDotYellow,
          (bleStatus === 'disconnected' || bleStatus === 'lost') && sidebar.statusDotRed,
        ]} />
        <Text style={[sidebar.statusText, { fontSize: r.fs.caption }]}>
          {bleStatus === 'connected'  ? 'Device ready' :
           bleStatus === 'connecting' ? 'Connecting…'  : 'No device'}
        </Text>
      </View>
    </View>
  );
}

const sidebar = StyleSheet.create({
  root: {
    backgroundColor:  colors.bg2,
    borderRightWidth: 0.5,
    borderRightColor: 'rgba(250,199,117,0.15)',
    flexDirection:    'column',
    flexShrink:       0,
  },
  brand: {
    padding:       20,
    paddingBottom: 16,
  },
  brandName: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.accent,
  },
  brandSub: {
    fontFamily: fonts.mono,
    color:      colors.steel,
    marginTop:  4,
  },
  nav: {
    flex: 1,
  },
  navItem: {
    paddingHorizontal: 20,
    borderLeftWidth:   3,
    borderLeftColor:   'transparent',
  },
  navItemActive: {
    borderLeftColor:  colors.accent,
    backgroundColor:  'rgba(250,199,117,0.08)',
  },
  navText: {
    fontFamily: fonts.mono,
    color:      colors.steel,
  },
  navTextActive: {
    color: colors.accent,
  },
  connectWrap: {
    paddingHorizontal: 16,
    paddingBottom:     12,
  },
  connectBtn: {
    backgroundColor: colors.accent,
    alignItems:      'center',
    borderRadius:    4,
  },
  connectBtnText: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         '#0C2340',
  },
  connectingLabel: {
    paddingVertical: 10,
    alignItems:      'center',
  },
  connectingText: {
    fontFamily:    fonts.mono,
    letterSpacing: 2,
    color:         colors.steel,
  },
  footer: {
    flexDirection: 'row',
    alignItems:    'center',
    padding:       20,
    gap:           8,
  },
  statusDot: {
    width:           8,
    height:          8,
    borderRadius:    4,
    backgroundColor: colors.steel,
  },
  statusDotConnected: {
    backgroundColor: colors.accent2,
  },
  statusDotGreen: {
    backgroundColor: '#22C55E',
  },
  statusDotYellow: {
    backgroundColor: '#EAB308',
  },
  statusDotRed: {
    backgroundColor: '#EF4444',
  },
  statusText: {
    fontFamily: fonts.mono,
    color:      colors.steel,
  },
});

// ── TopBar ───────────────────────────────────────────────────────────
function TopBar({
  activeView,
  bleStatus,
}: {
  activeView: AppView;
  bleStatus: ConnectionStatus;
}) {
  const r = useResponsive();

  const titles: Record<AppView, string> = {
    dashboard:      'Dashboard',
    exerciseSelect: 'New workout',
    activeSet:      'Active set',
    setSummary:     'Set complete',
    workoutSummary: 'Workout summary',
    history:        'History',
  };

  const isConnected = bleStatus === 'connected';

  return (
    <View style={[topbar.root, { height: r.topbar }]}>
      <Text style={[topbar.title, { fontSize: r.fs.section }]}>{titles[activeView]}</Text>
      <View style={[topbar.pill, isConnected && topbar.pillConnected]}>
        <Text style={[topbar.pillText, { fontSize: r.fs.caption }, isConnected && topbar.pillTextConnected]}>
          {isConnected ? '● Connected' : 'No device'}
        </Text>
      </View>
    </View>
  );
}

const topbar = StyleSheet.create({
  root: {
    backgroundColor:   colors.bg,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.border,
    flexDirection:     'row',
    alignItems:        'center',
    justifyContent:    'space-between',
    paddingHorizontal: 28,
  },
  title: {
    fontFamily:    fonts.mono,
    letterSpacing: 1.5,
    color:         colors.steelDk,
  },
  pill: {
    paddingVertical:   6,
    paddingHorizontal: 14,
    borderRadius:      4,
  },
  pillConnected: {
    backgroundColor: 'rgba(42,158,117,0.15)',
  },
  pillText: {
    fontFamily: fonts.mono,
    color:      colors.steel,
  },
  pillTextConnected: {
    color: colors.accent2,
  },
});

// ═══════════════════════════════════════════════════════════════════
export default function App() {
  const [fontsLoaded] = useFonts({
    Orbitron_400Regular,
    Orbitron_700Bold,
    Rajdhani_400Regular,
    Rajdhani_600SemiBold,
    IBMPlexMono_400Regular,
  });

  const [activeView,    setActiveView]    = useState<AppView>('dashboard');
  const [activeExKey,   setActiveExKey]   = useState<ExerciseKey | null>(null);
  const [activeWeightKg, setActiveWeightKg] = useState<number | null>(null);
  const [completedSet,  setCompletedSet]  = useState({
    reps: 0, peakVel: 0, avgRange: 0, axisData: [] as number[],
    repPeaks: [] as number[], weightKg: null as number | null,
    exerciseKey: null as ExerciseKey | null,
  });
  const [workoutResult, setWorkoutResult] = useState({ durationS: 0 });

  const workout = useWorkoutState();
  const ble     = useBluetooth();

  // ── Stable refs so the status effect always reads current values ──
  const activeExKeyRef      = useRef(activeExKey);
  activeExKeyRef.current    = activeExKey;
  const activeViewRef       = useRef(activeView);
  activeViewRef.current     = activeView;
  const workoutIsActiveRef  = useRef(workout.isActive);
  workoutIsActiveRef.current = workout.isActive;
  const startWorkoutRef     = useRef(workout.startWorkout);
  startWorkoutRef.current   = workout.startWorkout;
  const bleResetSetRef      = useRef(ble.resetSet);
  bleResetSetRef.current    = ble.resetSet;

  // ── Physical-button STATUS events drive navigation ────────────────
  useEffect(() => {
    const m = ble.statusMessage;
    if (!m) return;

    if (m === 'Countdown started') {
      if (!activeExKeyRef.current) setActiveExKey('CURL');
      if (!workoutIsActiveRef.current) startWorkoutRef.current();
      setActiveView('activeSet');

    } else if (m === 'Set started') {
      if (!activeExKeyRef.current) setActiveExKey('CURL');
      if (!workoutIsActiveRef.current) startWorkoutRef.current();
      bleResetSetRef.current();
      setActiveView('activeSet');

    } else if (m === 'Set ended') {
      if (activeViewRef.current === 'activeSet' && activeExKeyRef.current) {
        handleEndSet();
      }
      setActiveView('setSummary');
    }
  }, [ble.statusMessage]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleExerciseSelect(key: ExerciseKey, weightKg: number | null) {
    setActiveExKey(key);
    setActiveWeightKg(weightKg);
    ble.sendExercise(key);
    ble.resetSet();
    if (!workout.isActive) workout.startWorkout();
    if (ble.status === 'disconnected') ble.connect();
  }

  function handleMockSet() {
    const mockPeaks = [189.2, 184.1, 176.8, 169.3, 163.5, 157.2, 152.8, 148.6];
    if (!workout.isActive) workout.startWorkout();
    setActiveExKey('CURL');
    workout.commitSet({
      exerciseKey: 'CURL',
      reps:        8,
      peakVel:     189.2,
      avgRange:    162.6,
      axisData:    [],
      repPeaks:    mockPeaks,
      weightKg:    15,
      analysis:    null,
    });
    setCompletedSet({
      reps: 8, peakVel: 189.2, avgRange: 162.6, axisData: [],
      repPeaks: mockPeaks, weightKg: 15, exerciseKey: 'CURL',
    });
    setActiveView('setSummary');
  }

  function handleEndSet() {
    if (!activeExKey) return;
    workout.commitSet({
      exerciseKey: activeExKey,
      reps:        ble.repCount,
      peakVel:     ble.peakVel,
      avgRange:    ble.avgRange,
      axisData:    ble.axisBuffer.map(v => [v]),
      repPeaks:    ble.repPeaks,
      weightKg:    activeWeightKg,
      analysis:    null,
    });
    setCompletedSet({
      reps:        ble.repCount,
      peakVel:     ble.peakVel,
      avgRange:    ble.avgRange,
      axisData:    ble.axisBuffer,
      repPeaks:    ble.repPeaks,
      weightKg:    activeWeightKg,
      exerciseKey: activeExKey,
    });
  }

  function renderMainContent() {
    switch (activeView) {
      case 'dashboard':
        return (
          <HomeScreen
            bleStatus={ble.status}
            onNavigate={setActiveView}
            onDemoSet={handleMockSet}
          />
        );
      case 'exerciseSelect':
        return (
          <ExerciseSelectScreen
            onSelect={(key, weightKg) => {
              handleExerciseSelect(key, weightKg);
              setActiveView('activeSet');
            }}
          />
        );
      case 'activeSet':
        return (
          <ActiveSetScreen
            exerciseKey={activeExKey}
            setNumber={workout.currentSetNum}
            repCount={ble.repCount}
            peakVel={ble.peakVel}
            avgRange={ble.avgRange}
            axisBuffer={ble.axisBuffer}
            bleStatus={ble.status}
            statusMessage={ble.statusMessage}
            onEndSet={() => { handleEndSet(); setActiveView('setSummary'); }}
          />
        );
      case 'setSummary':
        return (
          <SetSummaryScreen
            setNumber={workout.currentSetNum - 1}
            reps={completedSet.reps}
            peakVel={completedSet.peakVel}
            avgRange={completedSet.avgRange}
            axisData={completedSet.axisData}
            repPeaks={completedSet.repPeaks}
            weightKg={completedSet.weightKg}
            exerciseKey={completedSet.exerciseKey}
            onAnalysisComplete={analysis => workout.updateLastSetAnalysis(analysis)}
            onNextSet={() => { ble.resetSet(); setActiveView('exerciseSelect'); }}
            onEndWorkout={() => {
              const result = workout.endWorkout();
              setWorkoutResult({ durationS: result.durationS });
              setActiveView('workoutSummary');
            }}
          />
        );
      case 'workoutSummary':
        return (
          <WorkoutSummaryScreen
            sets={workout.sets}
            durationS={workoutResult.durationS}
            onSaved={() => { workout.discardWorkout(); setActiveView('dashboard'); }}
            onDiscarded={() => { workout.discardWorkout(); setActiveView('dashboard'); }}
          />
        );
      case 'history':
        return <HistoryScreen />;
      default:
        return null;
    }
  }

  if (!fontsLoaded) {
    return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  }

  return (
    <View style={shell.root}>
      <Sidebar activeView={activeView} onNavigate={setActiveView} bleStatus={ble.status} onConnect={ble.connect} />
      <View style={shell.main}>
        <TopBar activeView={activeView} bleStatus={ble.status} />
        <ScrollView
          style={shell.contentScroll}
          contentContainerStyle={shell.contentContainer}
        >
          {renderMainContent()}
        </ScrollView>
      </View>
    </View>
  );
}

const shell = StyleSheet.create({
  root: {
    flex:            1,
    flexDirection:   'row',
    backgroundColor: colors.bg,
  },
  main: {
    flex:          1,
    flexDirection: 'column',
    overflow:      'hidden',
  },
  contentScroll: {
    flex: 1,
  },
  contentContainer: {
    flexGrow: 1,
    padding:  32,
  },
});
