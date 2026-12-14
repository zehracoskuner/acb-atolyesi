import { createContext, Fragment, memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Svg, { G, Path } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { message } from '../api';
import { characterDisplayColor, deleteCharacterRelation, relationMeta, saveCharacterPosition } from '../characters';
import type { CharacterRelation, MapCharacter } from '../characters';
import {
  NODE_H,
  NODE_W,
  MAX_SCALE,
  MIN_SCALE,
  centerOf,
  cameraAt,
  initialMapView,
  mapViewportCenter,
  pinchView,
  READING_SCALE,
  clamp,
  edgeShape,
  draggedPosition,
  fitView,
  layoutPositions,
  screenPoint,
  strokeFor,
  zoomAbout,
} from '../characterMapGeometry';
import type { Pt, View2D } from '../characterMapGeometry';
import { useResource } from '../useResource';
import { overlayColors, type AppColors } from '../palette';
import { useUI } from '../ui';
import { CharacterDialog, type DialogState } from './CharacterScreens';

function createMapLook(colors: AppColors) {
  const C = { board: colors.paper, panel: colors.card, panelHi: colors.soft, line: colors.line, text: colors.ink,
    muted: colors.muted, accent: colors.accent, onAccent: colors.onAccent, danger: colors.rust };
  return { C, styles: makeStyles(C) };
}
const MapLookContext = createContext<ReturnType<typeof createMapLook> | null>(null);
const ROTATIONS = [-2, 1.5, -1, 2, -1.5, 1, -2.5, 0.5];
const TOP_UI = 104;
const BOTTOM_UI = 96;
const noCharacters: MapCharacter[] = [];
const noRelations: CharacterRelation[] = [];

/* ── Küçük bileşenler ───────────────────────────────────── */

function Avatar({ name, color, size }: { name: string; color: string; size: number }) {
  const { C } = useContext(MapLookContext)!;
  const shape = { width: size, height: size, borderRadius: size / 2, backgroundColor: color };
  // The swatch may be a stored translucent character color. Match the initial
  // to the swatch as it appears on the current panel.
  const channels = (hex: string) => {
    const digits = hex.slice(1);
    return (digits.length <= 4 ? [...digits].map(digit => digit + digit) : digits.match(/../g)!)
      .map(pair => parseInt(pair, 16) / 255);
  };
  const [r, g, b, alpha = 1] = channels(color);
  const panel = channels(C.panel);
  const luminance = [r!, g!, b!].reduce((sum, colorChannel, index) => {
    const channel = colorChannel * alpha + panel[index]! * (1 - alpha);
    const weight = [0.2126, 0.7152, 0.0722][index]!;
    return sum + weight * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
  }, 0);
  return (
    <View style={[shape, { alignItems: 'center', justifyContent: 'center' }]}>
      <Text style={{ color: luminance > 0.179 ? '#000000' : '#FFFFFF', userSelect: 'none', fontWeight: '700', fontSize: size * 0.42 }}>
        {name.trim().charAt(0).toLocaleUpperCase('tr') || '?'}
      </Text>
    </View>
  );
}

function Btn({ label, onPress, kind = 'ghost', disabled }: { label: string; onPress: () => void; kind?: 'primary' | 'ghost' | 'danger'; disabled?: boolean }) {
  const { C, styles } = useContext(MapLookContext)!;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={[styles.btn, kind === 'primary' && styles.btnPrimary, kind === 'danger' && styles.btnDanger, disabled && { opacity: 0.4 }]}
    >
      <Text style={[styles.btnText, kind === 'primary' && { color: C.onAccent }, kind === 'danger' && { color: C.danger }]}>{label}</Text>
    </Pressable>
  );
}

/* ── Karakter kartı (kendi sürükleme hareketi) ──────────── */

type NodeProps = {
  char: MapCharacter;
  x: number;
  y: number;
  index: number;
  selected: boolean;
  opacity: number;
  view: View2D;
  canDrag: (id: string) => boolean;
  onCancel: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
  onEnd: (id: string) => void;
  onTap: (id: string) => void;
};

const NodeCard = memo(function NodeCard(props: NodeProps) {
  const { C, styles } = useContext(MapLookContext)!;
  const { char, x, y, index, selected, opacity, view } = props;
  const latest = useRef(props);
  latest.current = props;
  const origin = useRef<Pt>({ x: 0, y: 0 });
  const dragScale = useRef(1);
  const dragging = useRef(false);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: (event) => event.nativeEvent.touches.length >= 2,
        onPanResponderGrant: () => {
          origin.current = { x: latest.current.x, y: latest.current.y };
          dragScale.current = latest.current.view.s;
          dragging.current = false;
        },
        onPanResponderMove: (event, g) => {
          if (event.nativeEvent.touches.length > 1) return;
          if (!dragging.current && Math.hypot(g.dx, g.dy) < 6) return;
          dragging.current = true;
          const p = latest.current;
          if (!p.canDrag(p.char._id)) return;
          const point = draggedPosition(origin.current, { x: g.dx, y: g.dy }, dragScale.current);
          p.onMove(p.char._id, point.x, point.y);
        },
        onPanResponderRelease: () => {
          const p = latest.current;
          if (dragging.current) p.onEnd(p.char._id);
          else p.onTap(p.char._id);
        },
        onPanResponderTerminate: () => {
          const p = latest.current;
          if (dragging.current) p.onCancel(p.char._id);
        },
      }),
    [],
  );

  const color = characterDisplayColor(char.color, C.accent);
  const screen = screenPoint({ x, y }, view);
  return (
    <View
      {...responder.panHandlers}
      accessible
      accessibilityRole="button"
      accessibilityLabel={char.name}
      accessibilityState={{ selected }}
      onAccessibilityTap={() => props.onTap(char._id)}
      style={{ position: 'absolute', left: screen.x, top: screen.y, width: NODE_W * view.s, height: NODE_H * view.s,
        zIndex: selected ? 5 : 2 }}
    >
      <View pointerEvents="none" style={[
        styles.node, { opacity, transformOrigin: 'top left', transform: [{ scale: view.s }, { rotate: `${ROTATIONS[index % ROTATIONS.length]}deg` }] },
        selected && { borderColor: color, borderWidth: 2 },
      ]}>
        <View style={[styles.nodeStripe, { backgroundColor: color }]} />
        <Avatar name={char.name} color={color} size={34} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={2} style={styles.nodeName}>{char.name}</Text>
          {char.role ? <Text numberOfLines={1} style={styles.nodeRole}>{char.role}</Text> : null}
        </View>
      </View>
    </View>
  );
});

export default function CharacterMapScreen({ workId, initial }: { workId: string; initial?: DialogState }) {
  const { colors } = useUI();
  const look = useMemo(() => createMapLook(colors), [colors]);
  const { C, styles } = look;
  const insets = useSafeAreaInsets();
  const bottomInset = BOTTOM_UI + insets.bottom;
  const workQuery = '?workId=' + encodeURIComponent(workId);
  const people = useResource<{ items: MapCharacter[] }>('/characters' + workQuery);
  const relationships = useResource<{ items: CharacterRelation[] }>('/relationships' + workQuery);
  const { setData: setPeople } = people;
  const chars = people.data?.items ?? noCharacters;
  const rels = relationships.data?.items ?? noRelations;
  const status = people.error || relationships.error ? 'error' : people.data && relationships.data ? 'ready' : 'loading';

  const [view, setView] = useState<View2D>({ s: 1, tx: 0, ty: 0 });
  const viewRef = useRef(view);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const offset = useRef<Pt>({ x: 0, y: 0 });
  const viewportRef = useRef<View>(null);
  const fitSize = useRef<typeof size | null>(null);

  const [dragging, setDragging] = useState<Record<string, Pt>>({});
  const dragPositions = useRef(dragging);
  const savingPositions = useRef(new Set<string>());
  const deletingRelation = useRef(false);
  const [selectedNode, setSelectedNode] = useState<string | null>(initial && 'id' in initial ? initial.id : null);
  const [selectedEdge, setSelectedEdge] = useState<string | null>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogState | null>(initial ?? null);
  const [hiddenTypes, setHiddenTypes] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const basePositions = useMemo(() => layoutPositions(chars), [chars]);
  const pos = useMemo(() => ({ ...basePositions, ...dragging }), [basePositions, dragging]);

  const applyView = useCallback((v: View2D) => {
    viewRef.current = v;
    setView(v);
  }, []);

  const showToast = useCallback((text: string) => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const fit = useCallback(() => {
    const { w, h } = size;
    if (w && h) applyView(fitView(Object.values(pos), w, h, TOP_UI, bottomInset));
  }, [applyView, pos, size, bottomInset]);
  useEffect(() => {
    if (!chars.length) { fitSize.current = null; return; }
    if (status !== 'ready' || !size.w || !size.h || fitSize.current === size) return;
    const previousSize = fitSize.current;
    fitSize.current = size;
    if (!previousSize) {
      applyView(initialMapView(Object.values(pos), size.w, size.h, TOP_UI, bottomInset, selectedNode ? pos[selectedNode] : undefined));
    } else {
      const current = viewRef.current;
      const previousCenter = mapViewportCenter(previousSize.w, previousSize.h, TOP_UI, bottomInset);
      const currentCenter = mapViewportCenter(size.w, size.h, TOP_UI, bottomInset);
      applyView(pinchView(current, previousCenter, currentCenter, 1));
    }
  }, [status, chars.length, size, applyView, pos, bottomInset, selectedNode]);

  const charById = useMemo(() => new Map(chars.map((c) => [c._id, c])), [chars]);
  const relationMetas = useMemo(() => new Map(rels.map((r) => [r._id, relationMeta(r.type, r.typeName)])), [rels]);
  const visibleRels = useMemo(
    () => rels.filter((r) => !hiddenTypes.includes(relationMetas.get(r._id)!.key) && pos[r.from] && pos[r.to] && charById.has(r.from) && charById.has(r.to)),
    [rels, hiddenTypes, pos, charById, relationMetas],
  );
  const shapes = useMemo(
    () => visibleRels.flatMap((rel) => {
      const from = pos[rel.from];
      const to = pos[rel.to];
      return from && to ? [{ rel, shape: edgeShape(from, to, rel.directed !== false) }] : [];
    }),
    [visibleRels, pos],
  );
  const typeCounts = useMemo(() => {
    const counts = new Map<string, { count: number; meta: ReturnType<typeof relationMeta> }>();
    rels.forEach((r) => {
      if (!charById.has(r.from) || !charById.has(r.to)) return;
      const meta = relationMetas.get(r._id)!;
      counts.set(meta.key, { meta, count: (counts.get(meta.key)?.count ?? 0) + 1 });
    });
    return [...counts.values()];
  }, [rels, charById, relationMetas]);
  const relatedIds = useMemo(() => {
    if (!selectedNode) return null;
    const ids = new Set([selectedNode]);
    visibleRels.forEach((r) => {
      if (r.from === selectedNode) ids.add(r.to);
      if (r.to === selectedNode) ids.add(r.from);
    });
    return ids;
  }, [selectedNode, visibleRels]);
  const matchIds = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    if (!q) return null;
    return new Set(
      chars.filter((c) => c.name.toLocaleLowerCase('tr').includes(q) || (c.role || '').toLocaleLowerCase('tr').includes(q)).map((c) => c._id),
    );
  }, [query, chars]);

  const edgeObj = selectedEdge ? visibleRels.find((r) => r._id === selectedEdge) : undefined;

  const canDrag = useCallback((id: string) => !savingPositions.current.has(id), []);

  const moveNode = useCallback((id: string, x: number, y: number) => {
    const next = { ...dragPositions.current, [id]: { x, y } };
    dragPositions.current = next;
    setDragging(next);
  }, []);

  const cancelDrag = useCallback((id: string) => {
    if (savingPositions.current.has(id) || !dragPositions.current[id]) return;
    const next = { ...dragPositions.current };
    delete next[id];
    dragPositions.current = next;
    setDragging(next);
  }, []);

  const endNodeDrag = useCallback(async (id: string) => {
    const point = dragPositions.current[id];
    if (!point || savingPositions.current.has(id)) return;
    savingPositions.current.add(id);
    try {
      const x = Math.round(point.x);
      const y = Math.round(point.y);
      await saveCharacterPosition(workId, id, x, y);
      setPeople(previous => previous && {
        items: previous.items.map(character => character._id === id ? { ...character, x, y, positionMode: 'manual' } : character),
      });
    } catch (error) {
      showToast('Konum kaydedilemedi: ' + message(error));
    } finally {
      savingPositions.current.delete(id);
      cancelDrag(id);
    }
  }, [workId, setPeople, showToast, cancelDrag]);

  const tapNode = useCallback((id: string) => {
    setSelectedEdge(null);
    if (linkFrom) {
      if (linkFrom === id) return;
      setLinkFrom(null);
      setDialog({ mode: 'relation', id: linkFrom, target: id });
      return;
    }
    setSelectedNode(id);
    setDialog({ mode: 'detail', id });
  }, [linkFrom]);

  /* Tuval hareketleri: tek parmak kaydır, iki parmak yakınlaştır */

  const gesture = useRef({ count: 0, base: view, d0: 1, mid0: { x: 0, y: 0 } as Pt, origin: { x: 0, y: 0 } as Pt });
  const pinchPoints = useCallback((a: { pageX: number; pageY: number }, b: { pageX: number; pageY: number }) => ({
    distance: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) || 1,
    middle: { x: (a.pageX + b.pageX) / 2 - offset.current.x, y: (a.pageY + b.pageY) / 2 - offset.current.y },
  }), []);

  const tapBackground = () => {
    setSelectedNode(null);
    setSelectedEdge(null);
    setLinkFrom(null);
  };

  const background = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponderCapture: (e) => e.nativeEvent.touches.length >= 2,
        onMoveShouldSetPanResponder: (e, state) => e.nativeEvent.touches.length >= 2 || Math.hypot(state.dx, state.dy) > 6,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => {
          const [first, second] = e.nativeEvent.touches;
          gesture.current.count = first ? 1 : 0;
          gesture.current.base = viewRef.current;
          if (first) gesture.current.origin = { x: first.pageX, y: first.pageY };
          if (first && second) {
            const { distance, middle } = pinchPoints(first, second);
            Object.assign(gesture.current, { count: 2, d0: distance, mid0: middle });
          }
        },
        onPanResponderMove: (e) => {
          const t = e.nativeEvent.touches;
          const g = gesture.current;
          if (t.length >= 2) {
            const a = t[0]!;
            const b = t[1]!;
            const { distance, middle } = pinchPoints(a, b);
            if (g.count !== 2) {
              g.count = 2;
              g.base = viewRef.current;
              g.d0 = distance;
              g.mid0 = middle;
            }
            applyView(pinchView(g.base, g.mid0, middle, distance / g.d0));
          } else if (t.length === 1) {
            if (g.count !== 1) {
              g.count = 1;
              g.base = viewRef.current;
              g.origin = { x: t[0]!.pageX, y: t[0]!.pageY };
            }
            applyView({ s: g.base.s, tx: g.base.tx + (t[0]!.pageX - g.origin.x), ty: g.base.ty + (t[0]!.pageY - g.origin.y) });
          }
        },
        onPanResponderRelease: () => {
          gesture.current.count = 0;
        },
        onPanResponderTerminate: () => {
          gesture.current.count = 0;
        },
      }),
    [applyView, pinchPoints],
  );

  const onViewportLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      setSize(previous => previous.w === w && previous.h === h ? previous : { w, h });
      viewportRef.current?.measure((_x, _y, _w, _h, pageX, pageY) => {
        offset.current = { x: pageX, y: pageY };
      });
    },
    [],
  );

  const zoomBy = (factor: number) =>
    applyView(zoomAbout(viewRef.current, mapViewportCenter(size.w, size.h, TOP_UI, bottomInset), factor));

  /* Arama / filtre */

  const submitSearch = () => {
    const exact = query.trim().toLocaleLowerCase('tr');
    const first = chars.find(c => exact && c.name.toLocaleLowerCase('tr') === exact) ?? chars.find(c => matchIds?.has(c._id));
    if (!first) return showToast('Eşleşen karakter yok.');
    setLinkFrom(null);
    setSelectedNode(first._id);
    setSelectedEdge(null);
    const p = pos[first._id];
    if (p) applyView(cameraAt(centerOf(p), mapViewportCenter(size.w, size.h, TOP_UI, bottomInset), Math.max(viewRef.current.s, READING_SCALE)));
  };
  const toggleType = (type: string) => {
    if (edgeObj && relationMetas.get(edgeObj._id)?.key === type) setSelectedEdge(null);
    setHiddenTypes((hidden) => hidden.includes(type) ? hidden.filter((item) => item !== type) : [...hidden, type]);
  };

  const showDialog = (next: DialogState) => {
    setDialog(next);
    setSelectedNode('id' in next ? next.id : null);
    setSelectedEdge(null);
  };

  const confirmDeleteRelation = (rel: CharacterRelation) => {
    const a = charById.get(rel.from)?.name ?? '?';
    const b = charById.get(rel.to)?.name ?? '?';
    Alert.alert('İlişki silinsin mi?', a + ' – ' + b, [
      { text: 'Vazgeç', style: 'cancel' },
      {
        text: 'Sil',
        style: 'destructive',
        onPress: async () => {
          if (deletingRelation.current) return;
          deletingRelation.current = true;
          try {
            await deleteCharacterRelation(workId, rel._id);
            relationships.setData(previous => previous && { items: previous.items.filter(item => item._id !== rel._id) });
            setSelectedEdge(current => current === rel._id ? null : current);
          } catch (error) {
            showToast(message(error));
          } finally {
            deletingRelation.current = false;
          }
        },
      },
    ]);
  };

  const selectEdge = (rel: CharacterRelation) => {
    setLinkFrom(null);
    setSelectedNode(null);
    setSelectedEdge(rel._id);
  };

  /* ── Çizim ─────────────────────────────────────────────── */

  const pinScale = view.s / clamp(view.s, 0.6, 1.6);
  const bottomPad = insets.bottom + 12;
  const showFab = status === 'ready' && !edgeObj && !linkFrom;
  const edgeMeta = edgeObj ? relationMetas.get(edgeObj._id) : null;
  const edgeStrength = clamp(Math.round(edgeObj?.strength ?? 3), 1, 5);

  return (
    <MapLookContext.Provider value={look}>
    <SafeAreaView style={styles.root} edges={['left', 'right']}>
      {/* Tuval */}
      <View ref={viewportRef} testID="graph-canvas" style={styles.viewport} onLayout={onViewportLayout} {...background.panHandlers}>
        <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={tapBackground} />
        <View style={StyleSheet.absoluteFill} testID="character-map-world" pointerEvents="box-none">
          <Svg
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            width={size.w}
            height={size.h}
          >
            <G transform={`translate(${view.tx}, ${view.ty}) scale(${view.s})`}>
            {shapes.map(({ rel, shape }) => {
              const meta = relationMetas.get(rel._id)!;
              const isSelected = selectedEdge === rel._id;
              const related = selectedNode ? rel.from === selectedNode || rel.to === selectedNode : false;
              const opacity = isSelected ? 1 : selectedNode ? (related ? 0.95 : 0.12) : selectedEdge ? 0.3 : 0.75;
              return (
                <Fragment key={rel._id}>
                  {isSelected ? (
                    <Path d={shape.d} stroke={meta.color} strokeWidth={strokeFor(rel.strength) + 5} strokeOpacity={0.18} strokeLinecap="round" fill="none" />
                  ) : null}
                  <Path d={shape.d} stroke={meta.color} strokeWidth={strokeFor(rel.strength)} strokeLinecap="round" fill="none" opacity={opacity} />
                  {shape.arrow ? <Path d={shape.arrow} fill={meta.color} opacity={opacity} /> : null}
                </Fragment>
              );
            })}
            </G>
          </Svg>

          {chars.map((c, i) => {
            const p = pos[c._id];
            if (!p) return null;
            const dimmed = (relatedIds ? !relatedIds.has(c._id) : false) || (matchIds ? !matchIds.has(c._id) : false);
            return (
              <NodeCard
                key={c._id}
                char={c}
                x={p.x}
                y={p.y}
                index={i}
                selected={selectedNode === c._id || linkFrom === c._id}
                opacity={dimmed ? 0.3 : 1}
                view={view}
                canDrag={canDrag}
                onCancel={cancelDrag}
                onMove={moveNode}
                onEnd={endNodeDrag}
                onTap={tapNode}
              />
            );
          })}

          {shapes.map(({ rel, shape }) => {
            const pin = screenPoint(shape.mid, view);
            const meta = relationMetas.get(rel._id)!;
            const isSelected = selectedEdge === rel._id;
            const related = selectedNode ? rel.from === selectedNode || rel.to === selectedNode : false;
            const dim = !!selectedNode && !related;
            return (
              <Pressable
                key={`pin-${rel._id}`}
                accessibilityRole="button"
                accessibilityLabel={[charById.get(rel.from)?.name, charById.get(rel.to)?.name, meta.label].join(' · ')}
                onPress={() => selectEdge(rel)}
                hitSlop={8}
                style={[styles.pin, { left: pin.x - 18, top: pin.y - 18, opacity: dim ? 0.15 : 1, transform: [{ scale: pinScale }] }]}
              >
                <View style={[styles.pinDot, { backgroundColor: meta.color }, isSelected && styles.pinDotSelected]} />
                {isSelected || related ? (
                  <View pointerEvents="none" style={styles.pinChip}>
                    <Text numberOfLines={1} style={styles.pinChipText}>
                      {meta.emoji} {meta.label}
                      {rel.label ? ` · ${rel.label}` : ''}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Arama ve tür filtresi */}
      <View style={styles.top} pointerEvents="box-none">
        <View style={styles.search}>
          <TextInput
            accessibilityLabel="Karakter ara"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={submitSearch}
            placeholder="Karakter ara"
            placeholderTextColor={C.muted}
            returnKeyType="search"
            style={styles.searchInput}
          />
          {query ? (
            <Pressable accessibilityRole="button" accessibilityLabel="Aramayı temizle" onPress={() => setQuery('')} style={styles.searchAction}>
              <Ionicons name="close-outline" color={C.muted} size={20}/>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Karakteri haritada bul" accessibilityState={{ disabled: !query.trim() }}
            disabled={!query.trim()} onPress={submitSearch} style={styles.searchAction}>
            <Ionicons name="search-outline" color={query.trim() ? C.accent : C.muted} size={20}/>
          </Pressable>
        </View>
        {typeCounts.length ? (
          <ScrollView horizontal accessibilityLabel="İlişki filtreleri" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingHorizontal: 1 }} keyboardShouldPersistTaps="handled">
            {typeCounts.map(({ meta: m, count }) => {
              const off = hiddenTypes.includes(m.key);
              return (
                <Pressable key={m.key} accessibilityRole="checkbox" accessibilityLabel={m.label} aria-checked={!off} accessibilityState={{ checked: !off }} onPress={() => toggleType(m.key)} style={[styles.chip, { borderColor: off ? C.line : m.color }, off && { backgroundColor: C.panelHi }]}>
                  <Text style={styles.chipText}>
                    {m.emoji} {m.label} {count}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
      </View>

      {/* Yakınlaştırma */}
      <View style={styles.tools}>
        <Pressable accessibilityRole="button" accessibilityLabel="Yakınlaştır" accessibilityState={{ disabled: view.s >= MAX_SCALE }}
          disabled={view.s >= MAX_SCALE} style={[styles.tool, view.s >= MAX_SCALE && { opacity: .5 }]} onPress={() => zoomBy(1.3)}>
          <Text style={styles.toolText}>+</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Uzaklaştır" accessibilityState={{ disabled: view.s <= MIN_SCALE }}
          disabled={view.s <= MIN_SCALE} style={[styles.tool, view.s <= MIN_SCALE && { opacity: .5 }]} onPress={() => zoomBy(1 / 1.3)}>
          <Text style={styles.toolText}>−</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel="Haritayı ekrana sığdır" style={styles.tool} onPress={fit}>
          <Text style={styles.toolText}>⤢</Text>
        </Pressable>
      </View>

      {/* Alt çubuk: bağ kurma / bağ */}
      {linkFrom ? (
        <View style={[styles.bar, { bottom: bottomPad }]}>
          <Text style={styles.barTitle}>Bağ kurulacak karakteri seç</Text>
          <Text style={styles.barSub}>{charById.get(linkFrom)?.name} ile</Text>
          <View style={styles.row}>
            <Btn label="Vazgeç" onPress={() => setLinkFrom(null)} />
          </View>
        </View>
      ) : edgeObj && edgeMeta ? (
        <View style={[styles.bar, { bottom: bottomPad }]}>
          <Text style={styles.barTitle}>
            {charById.get(edgeObj.from)?.name ?? '?'} {edgeObj.directed === false ? '↔' : '→'} {charById.get(edgeObj.to)?.name ?? '?'}
          </Text>
          <Text style={styles.barSub}>
            {edgeMeta.emoji} {edgeMeta.label}   {'●'.repeat(edgeStrength)}
            {'○'.repeat(5 - edgeStrength)}
          </Text>
          {edgeObj.label ? <Text style={styles.barNote}>{edgeObj.label}</Text> : null}
          <View style={styles.row}>
            <Btn label="Bağı sil" kind="danger" onPress={() => confirmDeleteRelation(edgeObj)} />
            <Btn label="Kapat" onPress={() => setSelectedEdge(null)} />
          </View>
        </View>
      ) : null}

      {showFab ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Yeni karakter ekle" style={[styles.fab, { bottom: bottomPad }]} onPress={() => showDialog({ mode: 'new' })}>
          <Text style={styles.fabText}>+ Karakter</Text>
        </Pressable>
      ) : null}

      {toast ? (
        <View style={styles.toast} pointerEvents="none">
          <View style={styles.toastPill}>
            <Text accessibilityLiveRegion="polite" style={styles.toastText}>{toast}</Text>
          </View>
        </View>
      ) : null}

      {status === 'ready' && chars.length === 0 ? (
        <View style={styles.empty} pointerEvents="none">
          <Text style={styles.barTitle}>Henüz karakter yok</Text>
        </View>
      ) : null}

      {status !== 'ready' ? (
        <View style={styles.overlay}>
          {status === 'loading' ? (
            <ActivityIndicator color={C.accent} />
          ) : (
            <>
              <Text style={styles.barTitle}>Harita yüklenemedi</Text>
              <Text style={[styles.barSub, { textAlign: 'center' }]}>{message(people.error || relationships.error)}</Text>
              <Btn label="Tekrar dene" kind="primary" onPress={() => { void people.reload(); void relationships.reload(); }} />
            </>
          )}
        </View>
      ) : null}
      {dialog && status === 'ready' && <CharacterDialog
        key={dialog.mode + ('id' in dialog ? ':' + dialog.id : '')}
        dialog={dialog} workId={workId} characters={chars} relations={rels}
        onClose={() => setDialog(null)} onShow={showDialog}
        onStartLink={id => { setDialog(null); setSelectedNode(id); setLinkFrom(id); }}
        onSaved={item => setPeople(previous => previous && { items: previous.items.some(c => c._id === item._id)
          ? previous.items.map(c => c._id === item._id ? { ...c, ...item, imageUrl: item.imageUrl } : c) : [...previous.items, item] })}
        onDeleted={id => {
          setPeople(previous => previous && { items: previous.items.filter(c => c._id !== id) });
          relationships.setData(previous => previous && { items: previous.items.filter(r => r.from !== id && r.to !== id) });
          setSelectedNode(null); setDialog(null);
        }}
        onRelationSaved={item => relationships.setData(previous => previous && { items: [item, ...previous.items.filter(r => r._id !== item._id)] })}
        onRelationDeleted={id => relationships.setData(previous => previous && { items: previous.items.filter(r => r._id !== id) })}
      />}

    </SafeAreaView>
    </MapLookContext.Provider>
  );
}

const makeStyles = (C: { board: string; panel: string; panelHi: string; line: string; text: string; muted: string; accent: string; onAccent: string; danger: string }) => StyleSheet.create({
  root: { flex: 1, backgroundColor: C.board },
  viewport: { flex: 1, overflow: 'hidden' },

  node: {
    position: 'absolute',
    width: NODE_W,
    height: NODE_H,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 8,
    borderRadius: 8,
    backgroundColor: C.panel,
    borderWidth: 1,
    borderColor: C.line,
    shadowColor: overlayColors.shadow,
    shadowOpacity: 0.35,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  nodeStripe: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 5, borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
  nodeName: { color: C.text, userSelect: 'none', fontWeight: '700', fontSize: 12.5 },
  nodeRole: { color: C.muted, userSelect: 'none', fontSize: 11 },

  pin: { position: 'absolute', width: 36, height: 36, alignItems: 'center', justifyContent: 'center', zIndex: 6 },
  pinDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, borderColor: C.board },
  pinDotSelected: { width: 18, height: 18, borderRadius: 9, borderColor: C.text },
  pinChip: {
    position: 'absolute',
    left: 30,
    top: 6,
    maxWidth: 190,
    backgroundColor: C.panel,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  pinChipText: { color: C.text, fontSize: 12 },

  top: { position: 'absolute', left: 12, right: 12, top: 8, gap: 8 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingLeft: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
  },
  searchInput: { flex: 1, color: C.text, fontSize: 15 },
  searchAction: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chip: { minHeight: 44, justifyContent: 'center', borderWidth: 1, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: C.panel },
  chipText: { color: C.text, fontSize: 13 },

  tools: { position: 'absolute', right: 12, top: TOP_UI + 8, gap: 8 },
  tool: {
    width: 44,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  toolText: { color: C.text, fontSize: 20 },

  fab: {
    position: 'absolute',
    left: 12,
    height: 48,
    paddingHorizontal: 18,
    borderRadius: 24,
    backgroundColor: C.accent,
    justifyContent: 'center',
    elevation: 5,
  },
  fabText: { color: C.onAccent, userSelect: 'none', fontWeight: '700', fontSize: 15 },

  bar: {
    position: 'absolute',
    left: 12,
    right: 12,
    padding: 14,
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panel,
    elevation: 8,
  },
  barTitle: { color: C.text, fontSize: 16, fontWeight: '700' },
  barSub: { color: C.muted, fontSize: 13 },
  barNote: { color: C.text, fontSize: 13 },

  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },

  btn: {
    height: 42,
    paddingHorizontal: 16,
    borderRadius: 12,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.panelHi,
  },
  btnPrimary: { backgroundColor: C.accent, borderColor: C.accent },
  btnDanger: { backgroundColor: 'transparent', borderColor: C.danger },
  btnText: { color: C.text, fontWeight: '600' },

  toast: { position: 'absolute', left: 24, right: 24, top: TOP_UI, alignItems: 'center' },
  toastPill: { backgroundColor: C.panelHi, borderRadius: 12, borderWidth: 1, borderColor: C.line, paddingHorizontal: 14, paddingVertical: 10 },
  toastText: { color: C.text, fontSize: 13 },

  empty: { position: 'absolute', left: 24, right: 24, top: '40%', alignItems: 'center', gap: 6 },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 24, backgroundColor: C.board },
});
