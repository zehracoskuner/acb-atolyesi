import { PLOTWORLD_SCENE_AI_ENABLED, PLOTWORLD_DRAW_ENABLED } from "../../../shared/features.js";
import {
  useState, useEffect, useCallback, useRef, useMemo, useReducer, lazy, Suspense,
} from "react";
import { Link, useParams, useNavigate } from "react-router-dom";
import {
  ArrowLeft, ChartNoAxesCombined, Map, PanelLeft, PencilLine, Plus, Search, SlidersHorizontal, Workflow, X,
} from "lucide-react";
import {
  ReactFlow, Background, BackgroundVariant, Controls, MiniMap,
  addEdge, useNodesState, useEdgesState, MarkerType, Panel,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import { apiGet, apiPatch, apiPost, apiDelete } from "../lib/api";
import {
  CHAR_PALETTE, VOLUME_META,
  STRUCTURE_TEMPLATES, DEFAULT_TEMPLATE,
  buildActMeta, buildActOrder, calcTotalPages,
} from "../components/plotworld/constants";
import {
  layoutScenes, buildEdges,
  resolveCharIds, resolveCharNames,
} from "../components/plotworld/utils";
import SceneNode           from "../components/plotworld/SceneNode";
import DetailPanel         from "../components/plotworld/DetailPanel";
import SceneModal          from "../components/plotworld/SceneModal";
import CharacterArcPanel   from "../components/plotworld/CharacterArcPanel";
import StructureSetupModal from "../components/plotworld/StructureSetupModal";
import ButterflyModal      from "../components/plotworld/ButterflyModal";
import WorldEntryModal     from "../components/plotworld/WorldEntryModal";
import CausalEdge       from "../components/plotworld/CausalEdge";
import EdgeTypeSelector from "../components/plotworld/EdgeTypeSelector";
import { EDGE_TYPES as EDGE_TYPE_META, DEFAULT_EDGE_TYPE } from "../components/plotworld/constants";
import "../components/plotworld/SceneNode.css";
import "../components/plotworld/EdgeTypeSelector.css";
import AiAnalysisPanel    from "../components/plotworld/AiAnalysisPanel";

import "../styles/PlotWorldPage.css";
import "../components/plotworld/StructureSetupModal.css";
import "../styles/PlotWorldAiStyles.css";

/* ─── Sabitler ──────────────────────────────────────────── */
const NODE_TYPES = { sceneNode: SceneNode };
const PlotDrawArea = lazy(() => import("../components/plotworld/PlotDrawArea"));
const EDGE_TYPES_MAP = { causal: CausalEdge };  

const WORLD_CATEGORIES = ["locations", "timeline", "rules", "notes"];

const SIDE_TABS = [
  { key: "characters", label: "Karakterler" },
  { key: "rules",      label: "Evren" },
  { key: "notes",      label: "Notlar" },
];

const MAIN_TABS = [
  { key: "plot", label: "Sahne Panosu", icon: <Map size={16} aria-hidden="true" /> },
  { key: "draw", label: "Çizim Alanı", icon: <PencilLine size={16} aria-hidden="true" /> },
  { key: "arc",  label: "Karakter Arkı", icon: <ChartNoAxesCombined size={16} aria-hidden="true" /> },
];

const WORLD_CAT_BY_TAB = { rules: "rules", notes: "notes" };
const COMPACT_VIEWPORT = "(max-width: 760px)";
const FLOW_LABELS = {
  "node.a11yDescription.keyboardDisabled": "Sahneyi açmak için Enter veya Boşluk tuşuna bas. Seçili sahneyi ok tuşlarıyla taşıyabilir, Escape tuşuyla kapatabilirsin.",
  "controls.ariaLabel": "Pano kontrolleri",
  "controls.zoomIn.ariaLabel": "Yakınlaştır",
  "controls.zoomOut.ariaLabel": "Uzaklaştır",
  "controls.fitView.ariaLabel": "Panoyu ekrana sığdır",
};

/* ─── Toast Reducer ─────────────────────────────────────── */
const toastReducer = (state, action) => {
  switch (action.type) {
    case "ADD":    return [...state, { id: Date.now(), ...action.payload }];
    case "REMOVE": return state.filter(t => t.id !== action.id);
    default:       return state;
  }
};

/* ─── Modal State Helpers ───────────────────────────────── */
const createAddModal    = (act, prefill = null) => ({ mode: "add",       act, prefill });
const createEditModal   = (node)                 => ({ mode: "edit",      node });
const createEntryModal  = (category)             => ({ mode: "add_entry", category });

/* ══════════════════════════════════════════════════════════
   TOAST BİLEŞENİ
══════════════════════════════════════════════════════════ */
function Toast({ toasts }) {
  if (!toasts.length) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: "fixed", bottom: 24, right: 24, zIndex: 9999,
        display: "flex", flexDirection: "column", gap: 8,
        pointerEvents: "none",
      }}
    >
      {toasts.map(t => (
        <div
          key={t.id}
          style={{
            padding: "10px 16px", borderRadius: 8, fontSize: 13,
            background: t.type === "error" ? "#fee2e2" : "#d1fae5",
            color:      t.type === "error" ? "#991b1b" : "#065f46",
            boxShadow:  "0 2px 8px rgba(0,0,0,.12)",
            animation:  "slideInRight .2s ease",
            pointerEvents: "auto",
          }}
        >
          {t.message}
        </div>
      ))}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   SIDEBAR İTEM BİLEŞENİ
══════════════════════════════════════════════════════════ */
function CharacterItem({ char, index, isActive, sceneCount, isDraggable, onOpen }) {
  const color = char.color || CHAR_PALETTE[index % CHAR_PALETTE.length];
  const cId   = String(char._id);
  const dragging = useRef(false);

  return (
    <div
      role="button"
      aria-label={`${char.name} — karakter detayını aç`}
      tabIndex={0}
      className={[
        "pw-sitem",
        !isDraggable && "pw-sitem--btn",
        isActive && "pw-sitem--active",
        isDraggable && "pw-sitem--draggable",
      ].filter(Boolean).join(" ")}
      onClick={() => { if (!dragging.current) onOpen(); }}
      onPointerDown={() => { dragging.current = false; }}
      onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(); } }}
      draggable={isDraggable}
      onDragStart={e => {
        dragging.current = true;
        e.dataTransfer.setData("application/character", JSON.stringify({
          charId: cId, name: char.name, color, role: char.role || "",
        }));
        e.dataTransfer.effectAllowed = "copy";
      }}
    >
      <span className="pw-character-avatar" style={{ "--character-color": color }} aria-hidden="true">
        {char.name?.trim().slice(0, 1).toLocaleUpperCase("tr")}
      </span>
      <div className="pw-sitem-body">
        <div className="pw-sname">{char.name}</div>
        {char.role && <div className="pw-ssub">{char.role}</div>}
      </div>
      <span className="pw-sitem-count" aria-label={`${sceneCount} sahne`}>
        {sceneCount || ""}
      </span>
      {isActive && !isDraggable && (
        <span className="pw-sitem-filter-icon" aria-hidden="true">⊙</span>
      )}
      {isDraggable && (
        <span className="pw-sitem-drag-icon" aria-hidden="true">⠿</span>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   WORLD ENTRY İTEM BİLEŞENİ
══════════════════════════════════════════════════════════ */
function WorldEntryItem({ item, dotColor, onDelete, onOpen }) {
  return (
    <div className="pw-sitem" style={{ position: "relative" }}>
      <button className="pw-entry-open" onClick={onOpen}>
      <span className="pw-sdot" style={{ background: dotColor }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="pw-sname">{item.name}</span>
        {item.description && (
          <span className="pw-ssub">
            {item.description.length > 55
              ? `${item.description.slice(0, 55)}…`
              : item.description}
          </span>
        )}
      </span>
      </button>
      <button
        className="pw-delete-btn"
        aria-label={`${item.name} sil`}
        title="Sil"
        onClick={e => { e.stopPropagation(); onDelete(item._id); }}
      >
        ✕
      </button>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   SAHNE ARAMA KUTUSU
══════════════════════════════════════════════════════════ */
function SceneSearch({ value, onChange }) {
  return (
    <div className="pw-search">
      <Search className="pw-search-icon" size={16} aria-hidden="true" />
      <input
        type="search"
        placeholder="Sahne ara…"
        value={value}
        onChange={e => onChange(e.target.value)}
        className="pw-search-input"
        aria-label="Sahne ara"
      />
      {value && (
        <button
          className="pw-search-clear"
          aria-label="Aramayı temizle"
          onClick={() => onChange("")}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════════════════════
   ANA BİLEŞEN
══════════════════════════════════════════════════════════ */
export default function PlotWorldPage() {
  const { workId } = useParams();
  const navigate   = useNavigate();

  /* —— Temel veri —— */
  const [worldData,    setWorldData]    = useState(null);
  const [characters,   setCharacters]   = useState([]);
  const [characterMap, setCharacterMap] = useState({});
  const [loading,      setLoading]      = useState(true);
  const [error,        setError]        = useState(null);
  const [workTitle, setWorkTitle] = useState("");



  /* —— ReactFlow —— */
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const flowRef = useRef(null);

  /* —— Yapı —— */
  const [structure,          setStructure]          = useState(null);
  const [showStructureModal, setShowStructureModal] = useState(false);
  const [showGapPanel,       setShowGapPanel]       = useState(false);

  /* —— UI —— */
  const [activeMain,   setActiveMain]   = useState("plot");
  const [sideTab,      setSideTab]      = useState("characters");
  const [compact, setCompact] = useState(() => window.matchMedia(COMPACT_VIEWPORT).matches);
  const [sidebarOverride, setSidebarOverride] = useState(null);
  const sidebarOpen = sidebarOverride ?? !compact;
  const sidebarToggleRef = useRef(null);
  const sidebarCloseRef = useRef(null);
  const sceneFocusRef = useRef(null);
  const detailCloseRef = useRef(null);
  const [selectedNode, setSelectedNode] = useState(null);
  const [modal,        setModal]        = useState(null);
  const [saving,       setSaving]       = useState(false);
  const [pendingEdge,  setPendingEdge]  = useState(null); 

  useEffect(() => {
    const viewport = window.matchMedia(COMPACT_VIEWPORT);
    function updateViewport(event) {
      setCompact(event.matches);
      setSidebarOverride(null);
    }
    viewport.addEventListener("change", updateViewport);
    return () => viewport.removeEventListener("change", updateViewport);
  }, []);

  useEffect(() => {
    if (compact && sidebarOpen) sidebarCloseRef.current?.focus();
  }, [compact, sidebarOpen]);

  function closeSidebar() {
    setSidebarOverride(false);
    requestAnimationFrame(() => sidebarToggleRef.current?.focus());
  }

  function closeDetail() {
    const origin = sceneFocusRef.current;
    sceneFocusRef.current = null;
    setSelectedNode(null);
    origin?.focus();
  }

  /* —— Filtreler —— */
  const [filterCharId, setFilterCharId] = useState(null);
  const [filterActId,  setFilterActId]  = useState(null);
  const [sceneSearch,  setSceneSearch]  = useState("");

  useEffect(() => {
    if (!compact || activeMain !== "plot" || !(filterActId || filterCharId || sceneSearch)) return;
    const timer = setTimeout(() => {
      const flow = flowRef.current;
      const matches = flow?.getNodes().filter(node => !node.data.dimmed);
      if (matches?.length) flow.fitView({ nodes: matches, maxZoom: 1, padding: 0.2 });
    }, sceneSearch ? 150 : 0);
    return () => clearTimeout(timer);
  }, [compact, activeMain, filterActId, filterCharId, sceneSearch]);

  /* —— Butterfly —— */
  const [butterflyNode, setButterflyNode] = useState(null);

  /* —— Bağlantı modu (sadece ref yeterli + UI state) —— */
  const [connecting,  setConnecting]  = useState(false);
  const [connectFrom, setConnectFrom] = useState(null);
  const connectingRef                 = useRef(false);

  /* —— Toast —— */
  const [toasts, dispatchToast] = useReducer(toastReducer, []);

  /* ── Toast helpers ── */
  const toast = useCallback((message, type = "success") => {
    const id = Date.now();
    dispatchToast({ type: "ADD", payload: { message, type } });
    setTimeout(() => dispatchToast({ type: "REMOVE", id }), 3500);
  }, []);

  /* ── Dinamik akt meta/order ── */
  const actOrder = useMemo(
    () => structure ? buildActOrder(structure.acts) : [],
    [structure],
  );

  const actMeta = useMemo(
    () => structure ? buildActMeta(structure.acts) : [],
    [structure],
  );

  /* ── Toplam sayfa tahmini ── */
  const totalPages = useMemo(() => calcTotalPages(nodes), [nodes]);

  /* ══════════════════════════════════════════════════════
     KLAVYE KISAYOLLARI
  ══════════════════════════════════════════════════════ */
  useEffect(() => {
    function handleKey(e) {
      if (e.defaultPrevented || e.target.closest?.("dialog")) return;
      // Escape — kapat / iptal
      if (e.key === "Escape") {
        if (connecting)        { stopConnect();      return; }
        if (modal)             { !saving && setModal(null); return; }
        if (butterflyNode)     { setButterflyNode(null); return; }
        if (compact && sidebarOpen) { closeSidebar(); return; }
        if (selectedNode)      { closeDetail(); return; }
        if (filterCharId || filterActId) {
          setFilterCharId(null);
          setFilterActId(null);
          return;
        }
      }
      // Ctrl/Cmd + F — arama odağı
      if ((e.ctrlKey || e.metaKey) && e.key === "f" && activeMain === "plot") {
        e.preventDefault();
        document.querySelector(".pw-search-input")?.focus();
      }
      // Ctrl/Cmd + Enter — yeni sahne
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && activeMain === "plot" && !modal) {
        e.preventDefault();
        setModal(createAddModal(filterActId || actOrder[0]));
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [connecting, modal, saving, butterflyNode, compact, sidebarOpen, selectedNode,
      filterCharId, filterActId, activeMain, actOrder]);

  /* ══════════════════════════════════════════════════════
     VERİ YÜKLE
  ══════════════════════════════════════════════════════ */
  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        setLoading(true);
        setError(null);

        const [worldRes, plotRes, charRes, workRes] = await Promise.all([
          apiGet(`/world/${workId}`),
          apiGet(`/plots/${workId}`),
          apiGet(`/characters?workId=${workId}`),
          apiGet(`/works/${workId}`),
        ]);
        if (cancelled) return;

        setWorldData(worldRes);

        const chars = charRes.items || [];
        const cMap  = Object.fromEntries(chars.map(c => [String(c._id), c]));
        setCharacters(chars);
        setCharacterMap(cMap);
        setWorkTitle(workRes?.item?.title || "");

        /* Yapı çözümleme */
        const savedStructure = worldRes?.world?.structure;
        let currentStructure;
        let currentActOrder;

        if (savedStructure?.acts?.length) {
          currentStructure = savedStructure;
          currentActOrder  = buildActOrder(savedStructure.acts);
        } else {
          const defaultActs = STRUCTURE_TEMPLATES[DEFAULT_TEMPLATE].acts;
          currentStructure  = { templateId: DEFAULT_TEMPLATE, acts: defaultActs };
          currentActOrder   = buildActOrder(defaultActs);
          setShowStructureModal(true);
        }
        setStructure(currentStructure);

        /* Sahneleri çözümle (yeni flat format + eski nested fallback) */
        let scenes = [];
        if (plotRes.plot?.scenes?.length > 0) {
          scenes = plotRes.plot.scenes.map(s => ({
            ...s,
            act: s.act || currentActOrder[0],
          }));
        } else {
          const allActs = plotRes.plot?.acts || {};
          const ACT_MAP = {
            beginning: currentActOrder[0] || "giris",
            middle:    currentActOrder[1] || "gelisme",
            end:       currentActOrder[2] || "sonuc",
          };
          scenes = Object.entries(allActs).flatMap(([key, arr]) => {
            const act = ACT_MAP[key] || key;
            return (arr || []).map(s => ({ ...s, act }));
          });
        }

        const newNodes = layoutScenes(scenes, cMap, currentActOrder);
        const newEdges = buildEdges(scenes);
        setNodes(newNodes);
        setEdges(newEdges);
      } catch (err) {
        if (!cancelled) {
          console.error("Veri yükleme hatası:", err);
          setError("Veriler yüklenemedi. Lütfen tekrar deneyin.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, [workId, setNodes, setEdges]);

useEffect(() => {
  window.__acbTourTrigger = window.__acbTourTrigger || {};
  window.__acbTourTrigger.openDrawTab = () => { if (PLOTWORLD_DRAW_ENABLED) setActiveMain("draw"); };
  window.__acbTourTrigger.openArcTab  = () => setActiveMain("arc");
  return () => {
    delete window.__acbTourTrigger.openDrawTab;
    delete window.__acbTourTrigger.openArcTab;
  };
}); // dependency array YOK

  const startConnectFrom = useCallback((nodeId) => {
    setConnectFrom(nodeId);
    setConnecting(true);
    connectingRef.current = true;
    setSelectedNode(null);
  }, []);

  const handleDeleteSceneById = useCallback(async (nodeId) => {
    // Optimistic update
    const prevNodes = nodes;
    const prevEdges = edges;
    setNodes(prev => prev.filter(n => n.id !== nodeId));
    setEdges(prev => prev.filter(e => e.source !== nodeId && e.target !== nodeId));
    setSelectedNode(prev => prev?.id === nodeId ? null : prev);

    try {
      await apiDelete(`/plots/${workId}/scenes/${nodeId}`);
      toast("Sahne silindi.");
    } catch {
      // Rollback
      setNodes(prevNodes);
      setEdges(prevEdges);
      toast("Sahne silinemedi.", "error");
    }
  }, [workId, nodes, edges, toast, setNodes, setEdges]);

  /* ══════════════════════════════════════════════════════
     DISPLAY NODES — filtreler ve perde görünümü
  ══════════════════════════════════════════════════════ */

const displayNodes = useMemo(() => {
  const searchLower = sceneSearch.toLowerCase();

  return nodes.map(n => {
    const inActFilter    = !filterActId  || n.data.act === filterActId;
    const inCharFilter   = !filterCharId || (n.data.charIds || []).includes(filterCharId);
    const inSearchFilter = !sceneSearch  ||
      (n.data.label || "").toLowerCase().includes(searchLower) ||
      (n.data.goal  || "").toLowerCase().includes(searchLower) ||
      (n.data.desc  || "").toLowerCase().includes(searchLower);

    const visible  = inActFilter && inCharFilter && inSearchFilter;
    const actColor = actMeta[n.data.act]?.color || "#888";
    const actLabel = actMeta[n.data.act]?.label || n.data.act || "—";

    return {
      ...n,
      ariaLabel: n.data.label,
      data: {
        ...n.data,
        actColor,
        actLabel,
        dimmed:      !visible,
        highlighted: visible && (!!filterActId || !!filterCharId || !!sceneSearch),
      },
    };
  });
}, [nodes, filterCharId, filterActId, sceneSearch, actMeta]);

  /* ══════════════════════════════════════════════════════
     REACT FLOW HANDLERS
  ══════════════════════════════════════════════════════ */
const onConnect = useCallback(({ source, target }) => {
  if (source === target) return;
  setPendingEdge({ source, target });
}, []);

  const onEdgesDelete = useCallback(async (deleted) => {
    const results = await Promise.allSettled(
      deleted.map(edge =>
        apiPatch(`/plots/${workId}/scenes/${edge.source}/disconnect`, { targetId: edge.target })
      )
    );
    const failed = results.filter(r => r.status === "rejected");
    if (failed.length) {
      toast(`${failed.length} bağlantı kaldırılamadı.`, "error");
    }
  }, [workId, toast]);
  const onNodesDelete = useCallback((deleted) => {
    deleted.forEach(n => {
      if (n.type === "sceneNode") handleDeleteSceneById(n.id);
    });
  }, [handleDeleteSceneById]);

const onNodeClick = useCallback((event, node) => {
  if (node.type !== "sceneNode") return;

  if (connectingRef.current && connectFrom && connectFrom !== node.id) {
    onConnect({ source: connectFrom, target: node.id });
    stopConnect();
    return;
  }

  const rawNode = nodes.find(n => n.id === node.id) || node;
  const resolvedChars = (rawNode.data.charIds || [])
    .map(id => characterMap[id]?.name)
    .filter(Boolean);

  const fromKeyboard = event.type === "keydown";
  sceneFocusRef.current = compact || fromKeyboard ? event.target.closest(".react-flow__node") : null;
  setSelectedNode({
    ...rawNode,
    data: {
      ...rawNode.data,
      chars: resolvedChars,
    },
  });
  if (compact || fromKeyboard) requestAnimationFrame(() => detailCloseRef.current?.focus());
}, [compact, connectFrom, onConnect, nodes, characterMap]);

  function handleBoardKeyDown(event) {
    if (event.key !== "Enter" && event.key !== " ") return;
    if (!event.target.matches(".react-flow__node")) return;
    const node = displayNodes.find(scene => scene.id === event.target.dataset.id);
    if (!node || node.data.dimmed) return;
    event.preventDefault();
    onNodeClick(event, node);
  }

  const onNodeDragStop = useCallback(async (_, node) => {
    if (node.type !== "sceneNode") return;

    // Perde ARTIK konumdan türetilmiyor — sürükleme yalnızca pozisyonu kaydeder.
    try {
      await apiPatch(`/plots/${workId}/scenes/${node.id}`, {
        position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
      });
    } catch {
      console.warn("Pozisyon kaydedilemedi:", node.id);
    }
  }, [workId]);

  const onPaneClick = useCallback(() => {
    setSelectedNode(null);
    if (connecting) stopConnect();
  }, [connecting]);

  /* ══════════════════════════════════════════════════════
     BAĞLANTI MODU
  ══════════════════════════════════════════════════════ */

  function stopConnect() {
    setConnecting(false);
    setConnectFrom(null);
    connectingRef.current = false;
  }

  /* ══════════════════════════════════════════════════════
     YAPI KAYDET
  ══════════════════════════════════════════════════════ */
  async function handleStructureSave(templateId, acts) {
    const newStructure = { templateId, acts };
    setStructure(newStructure);
    setShowStructureModal(false);
    try {
      await apiPatch(`/world/${workId}`, { structure: newStructure });
      toast("Perde yapısı kaydedildi.");
    } catch {
      toast("Yapı kaydedilemedi.", "error");
    }
  }

  /* ══════════════════════════════════════════════════════
     CRUD — SAHNE
  ══════════════════════════════════════════════════════ */
  async function handleAddScene(formData) {
    setSaving(true);
    try {
      const res = await apiPost(`/plots/${workId}/scenes`, {
        act:           formData.act,
        title:         formData.title,
        goal:          formData.goal          || "",
        volume:        formData.volume        || "",
        isAlternative: formData.isAlternative || false,
        description:   formData.description   || "",
        status:        formData.status        || "idea",
        characters:    formData.charIds       || [],
      });

      const newScene = { ...res.scene, act: formData.act };
      const actIdx   = actOrder.indexOf(formData.act);
      const sameActN = nodes.filter(n => n.data.act === formData.act).length;
      const actColor = actMeta[formData.act]?.color || "#888";

      setNodes(prev => [
        ...prev,
        {
          id:       String(newScene._id),
          type:     "sceneNode",
          position: { x: actIdx * 300 + 60, y: sameActN * 170 + 60 },
          data: {
            label:         newScene.title,
            goal:          newScene.goal          || formData.goal     || "",
            volume:        newScene.volume        || formData.volume   || "",
            isAlternative: newScene.isAlternative || formData.isAlternative || false,
            chapter:       newScene.chapter       || "",
            time:          newScene.time          || "",
            charIds:       formData.charIds       || [],
            chars:         (formData.charIds || [])
              .map(id => characterMap[id]?.name)
              .filter(Boolean),
            act:     formData.act,
            actColor,
            status:  newScene.status || formData.status || "idea",
            desc:    newScene.description || "",
            raw:     newScene,
          },
        },
      ]);

      setModal(null);
      toast(`"${newScene.title}" sahnesi eklendi.`);
    } catch {
      toast("Sahne eklenemedi.", "error");
    } finally {
      setSaving(false);
    }
  }

  async function handleEditScene(formData) {
    if (!modal?.node) return;
    const nodeId = modal.node.id;
    setSaving(true);

    // Optimistic update
    const prevNodes = nodes;

    try {
      const res = await apiPatch(`/plots/${workId}/scenes/${nodeId}`, {
        title:         formData.title,
        goal:          formData.goal          || "",
        volume:        formData.volume        || "",
        isAlternative: formData.isAlternative || false,
        description:   formData.description   || "",
        status:        formData.status,
        characters:    formData.charIds,
        act:           formData.act,
      });

      const rawChars    = res.scene.characters || [];
      const updatedData = {
        label:         res.scene.title,
        goal:          res.scene.goal          || formData.goal     || "",
        volume:        res.scene.volume        || formData.volume   || "",
        isAlternative: res.scene.isAlternative || formData.isAlternative || false,
        chapter:       res.scene.chapter       || "",
        time:          res.scene.time          || "",
        charIds: rawChars.length
          ? resolveCharIds(rawChars)
          : formData.charIds,
        chars: rawChars.length
          ? resolveCharNames(rawChars, characterMap)
          : (formData.charIds || []).map(id => characterMap[id]?.name).filter(Boolean),
        status:  res.scene.status,
        desc:    res.scene.description || "",
        act:     res.scene.act,
        actColor: actMeta[res.scene.act]?.color || "#888",
        raw:     res.scene,
      };

      setNodes(prev => prev.map(n =>
        n.id === nodeId ? { ...n, data: { ...n.data, ...updatedData } } : n
      ));
      setSelectedNode(prev =>
        prev?.id === nodeId ? { ...prev, data: { ...prev.data, ...updatedData } } : prev
      );

      setModal(null);
      toast(`"${formData.title}" güncellendi.`);
    } catch {
      setNodes(prevNodes);
      toast("Sahne güncellenemedi.", "error");
    } finally {
      setSaving(false);
    }
  }

  /* ══════════════════════════════════════════════════════
     CRUD — DÜNYA GİRİŞLERİ
  ══════════════════════════════════════════════════════ */
  async function handleSaveEntry(formData) {
    setSaving(true);
    try {
      const { category, ...fields } = formData;
      if (category === "characters") {
        const res = await apiPatch(`/characters/${modal.entry._id}`, { ...fields, workId });
        if (!res.item) throw new Error("Eksik kayıt yanıtı");
        setCharacters(prev => prev.map(c => c._id === res.item._id ? res.item : c));
        setCharacterMap(prev => ({ ...prev, [res.item._id]: res.item }));
        setModal(prev => ({ ...prev, entry: res.item }));
      } else {
        const res = modal.entry
          ? await apiPatch(`/world/${workId}/entries/${modal.entry._id}`, formData)
          : await apiPost(`/world/${workId}/entries`, formData);
        if (!res.entry) throw new Error("Eksik kayıt yanıtı");
        setWorldData(prev => ({ ...prev, world: { ...prev.world, [category]: modal.entry
          ? (prev.world[category] || []).map(e => e._id === res.entry._id ? res.entry : e)
          : [...(prev.world[category] || []), res.entry] } }));
        setModal(prev => ({ ...prev, mode: "edit_entry", entry: res.entry }));
      }
      return true;
    } catch { return false; }
    finally { setSaving(false); }
  }

  async function handleDeleteWorldEntry(entryId) {
    if (!window.confirm("Bu girişi silmek istediğine emin misin?")) return;

    // Optimistic update
    const prevWorldData = worldData;
    setWorldData(prev => {
      const newWorld = { ...prev.world };
      WORLD_CATEGORIES.forEach(cat => {
        if (newWorld[cat]) {
          newWorld[cat] = newWorld[cat].filter(e => e._id !== entryId);
        }
      });
      return { ...prev, world: newWorld };
    });

    try {
      await apiDelete(`/world/${workId}/entries/${entryId}`);
      toast("Giriş silindi.");
    } catch {
      setWorldData(prevWorldData);
      toast("Giriş silinemedi.", "error");
    }
  }

  async function handleEdgeTypeSelect(edgeType) {
  if (!pendingEdge) return;
  const { source, target } = pendingEdge;
  setPendingEdge(null);
 
  const resolvedType = edgeType || DEFAULT_EDGE_TYPE;
  const et = EDGE_TYPE_META[resolvedType] || EDGE_TYPE_META[DEFAULT_EDGE_TYPE];
 
  const newEdge = {
    id:        `e-${source}-${target}`,
    source,
    target,
    type:      "causal",
    data:      { edgeType: resolvedType },
    markerEnd: { type: MarkerType.ArrowClosed, color: et.color },
    style:     { stroke: `${et.color}99`, strokeWidth: 1.5 },
  };
 
  setEdges(eds => addEdge(newEdge, eds));
 
  try {
    await apiPatch(`/plots/${workId}/scenes/${source}/connect`, {
      targetId: target,
      edgeType: resolvedType,
    });
  } catch {
    setEdges(eds => eds.filter(e => e.id !== newEdge.id));
    toast("Bağlantı kurulamadı.", "error");
  }
}

  /* ══════════════════════════════════════════════════════
     YARDIMCILAR
  ══════════════════════════════════════════════════════ */
  const connCounts = useCallback((id) => ({
    out: edges.filter(e => e.source === id).length,
    in:  edges.filter(e => e.target === id).length,
  }), [edges]);

  const charSceneCount = useCallback(
    (charId) => nodes.filter(n => (n.data.charIds || []).includes(charId)).length,
    [nodes],
  );

  const actSceneCount = useCallback(
    (actId) => nodes.filter(n => n.data.act === actId).length,
    [nodes],
  );

  const toggleCharFilter = useCallback((charId) => {
    setFilterCharId(prev => prev === charId ? null : charId);
    setSelectedNode(null);
  }, []);

  const toggleActFilter = useCallback((actId) => {
    setFilterActId(prev => prev === actId ? null : actId);
    setSelectedNode(null);
  }, []);

  const clearAllFilters = useCallback(() => {
    setFilterActId(null);
    setFilterCharId(null);
    setSceneSearch("");
  }, []);

  const world = worldData?.world;

  /* ══════════════════════════════════════════════════════
     SIDEBAR İÇERİK
  ══════════════════════════════════════════════════════ */
  function renderSideContent() {
    /* Karakterler sekmesi */
    if (sideTab === "characters") {
      if (!characters.length) {
        return (
          <p className="pw-empty-text">
            Henüz karakter eklenmemiş.
          </p>
        );
      }
      const isDraggable = activeMain === "draw";
      return (
        <>
          <div className="pw-section-label">Ana Karakterler</div>
          {characters.map((c, i) => (
            <CharacterItem
              key={String(c._id)}
              char={c}
              index={i}
              isActive={filterCharId === String(c._id)}
              sceneCount={charSceneCount(String(c._id))}
              isDraggable={isDraggable}
              onOpen={() => setModal({ mode: "edit_entry", category: "characters", entry: c })}
            />
          ))}
          {filterCharId && (
            <button
              className="pw-filter-clear"
              onClick={() => setFilterCharId(null)}
            >
              × Filtreyi Kaldır
            </button>
          )}
        </>
      );
    }

    /* Evren / Notlar sekmeleri */
    const category = WORLD_CAT_BY_TAB[sideTab];
    if (!category) return null;

    const items    = world?.[category] || [];
    const dotColor = sideTab === "rules" ? "#0891b2" : "#8b5cf6";

    if (!items.length) {
      return <p className="pw-empty-text">Henüz giriş eklenmemiş.</p>;
    }

    return items.map(item => (
      <WorldEntryItem
        key={item._id}
        item={item}
        dotColor={dotColor}
        onDelete={handleDeleteWorldEntry}
        onOpen={() => setModal({ mode: "edit_entry", category, entry: item })}
      />
    ));
  }

  /* ══════════════════════════════════════════════════════
     LOADING / ERROR
  ══════════════════════════════════════════════════════ */
  if (loading) {
    return (
      <div className="pw-loading" role="status" aria-label="Hikaye evreni yükleniyor">
        <div className="pw-loading-ring">
          <div /><div /><div /><div />
        </div>
        <span className="pw-loading-text">Hikaye evreni yükleniyor…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="pw-error" role="alert">
        <div className="pw-error-icon" aria-hidden="true">⚠</div>
        <div className="pw-error-msg">{error}</div>
        <button
          className="pw-btn pw-btn--ghost"
          onClick={() => window.location.reload()}
        >
          Yeniden Dene
        </button>
      </div>
    );
  }

  /* ══════════════════════════════════════════════════════
     RENDER
  ══════════════════════════════════════════════════════ */
  const hasActiveFilters = filterCharId || filterActId || sceneSearch;

  return (
    <div className="pw-root" data-theme="light">

      {/* ─── TOAST ─── */}
      <Toast toasts={toasts} dispatch={dispatchToast} />

      <header className="pw-header" inert={compact && sidebarOpen}>
        <div className="pw-identity">
          <Link to={`/work/${workId}`} className="pw-icon-btn pw-back" aria-label="Eser atölyesine dön" title="Eser atölyesine dön">
            <ArrowLeft size={19} aria-hidden="true" />
          </Link>
          <span className="pw-mark" aria-hidden="true"><Workflow size={22} /></span>
          <div className="pw-identity-text">
            <span className="pw-product-name">PlotWorld</span>
            <h1 className="pw-work-title" title={workTitle || world?.title}>{workTitle || world?.title || "Hikâye Evreni"}</h1>
          </div>
        </div>

        <nav className="pw-tabbar" role="tablist" aria-label="Ana görünüm sekmeleri">
          {MAIN_TABS.filter(tab => tab.key !== "draw" || PLOTWORLD_DRAW_ENABLED).map(({ key, label, icon }) => (
            <button
              key={key}
              role="tab"
              aria-selected={activeMain === key}
              className={`pw-mtab ${activeMain === key ? "pw-mtab--active" : ""}`}
              onClick={() => setActiveMain(key)}
              data-tour={key === "plot" ? "plotworld-board-tab" : key === "arc" ? "plotworld-ark-btn" : undefined}
            >
              {icon}
              {label}
            </button>
          ))}
        </nav>

        {activeMain === "plot" && <SceneSearch value={sceneSearch} onChange={setSceneSearch} />}

        <div className="pw-header-actions">
          {PLOTWORLD_SCENE_AI_ENABLED && activeMain === "plot" && <button
            className={`pw-mtab pw-mtab--ai ${showGapPanel ? "pw-mtab--ai-active" : ""}`}
            data-tour="plotworld-ai-btn"
            aria-pressed={showGapPanel}
            aria-label="AI Analiz"
            onClick={() => setShowGapPanel(prev => !prev)}
          >
            {showGapPanel ? "× Kapat" : "✦ AI Analiz"}
          </button>}
          <button
            className="pw-icon-btn pw-sidebar-toggle"
            ref={sidebarToggleRef}
            data-tour="plotworld-world-tabs"
            aria-label="Hikâye evreni paneli"
            aria-controls="pw-world-panel"
            aria-expanded={sidebarOpen}
            title="Hikâye evreni paneli"
            onClick={() => setSidebarOverride(!sidebarOpen)}
          >
            <PanelLeft size={19} aria-hidden="true" />
          </button>
          <button
            className="pw-mtab pw-mtab--action"
            data-tour="plotworld-sahne-ekle"
            aria-label="Yeni sahne ekle (Ctrl+Enter)"
            onClick={() => setModal(createAddModal(filterActId || actOrder[0]))}
          >
            <Plus size={18} aria-hidden="true" /> Yeni sahne
          </button>
        </div>
      </header>

      <div className="pw-workspace">
      {compact && sidebarOpen && (
        <button type="button" className="pw-sheet-backdrop" tabIndex={-1} aria-label="Hikâye evreni panelini kapat" onClick={closeSidebar} />
      )}
      <aside
        className="pw-sidebar"
        id="pw-world-panel"
        hidden={!sidebarOpen}
        role={compact ? "dialog" : undefined}
        aria-modal={compact && sidebarOpen ? true : undefined}
        aria-labelledby="pw-world-panel-title"
      >

        <div className="pw-sidebar-header">
          <div className="pw-sidebar-heading">
            <h2 className="pw-world-title" id="pw-world-panel-title" data-tour="plotworld-baslik">{world?.title || "Hikâye Evreni"}</h2>
            {compact && <button ref={sidebarCloseRef} className="pw-icon-btn" aria-label="Evren panelini kapat" onClick={closeSidebar}>
              <X size={19} aria-hidden="true" />
            </button>}
          </div>
          <div className="pw-world-stats">
            <span className="pw-stat">
              <span className="pw-stat-n">{characters.length}</span> karakter
            </span>
            {totalPages > 0 && (
              <>
                <span className="pw-stat-sep">·</span>
                <span className="pw-stat">
                  <span className="pw-stat-n">~{totalPages}</span> sayfa
                </span>
              </>
            )}
          </div>
        </div>

        {/* İçerik sekmeleri */}
        <nav className="pw-stabs" role="tablist" aria-label="Hikâye evreni sekmeleri">
          {SIDE_TABS.map(({ key, label }) => (
            <button
              key={key}
              role="tab"
              aria-selected={sideTab === key}
              className={`pw-stab ${sideTab === key ? "pw-stab--active" : ""}`}
              onClick={() => setSideTab(key)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="pw-sidebar-body" role="tabpanel">
          {renderSideContent()}
        </div>

        <div className="pw-sidebar-footer">
          <button
            className="pw-add-btn"
            onClick={() => sideTab === "characters"
              ? navigate(`/work/${workId}/characters`)
              : setModal(createEntryModal(WORLD_CAT_BY_TAB[sideTab]))}
          >
            <Plus size={16} aria-hidden="true" />
            {sideTab === "characters" ? "Karakter ekle" : sideTab === "rules" ? "Evren bilgisi ekle" : "Not ekle"}
          </button>
        </div>
      </aside>

      <main className="pw-main" inert={compact && sidebarOpen}>
        {activeMain === "plot" && <div className="pw-board-toolbar">
          <nav className="pw-act-tabs" data-tour="plotworld-perde-yapi" aria-label="Perde filtresi">
            <button
              className="pw-act-tab"
              aria-pressed={!filterActId}
              onClick={() => { setFilterActId(null); setSelectedNode(null); }}
            >
              {compact ? "Tümü" : "Tüm perdeler"}
              <span className="pw-act-tab-cnt" aria-label={`${nodes.length} sahne`}>{nodes.length}</span>
            </button>
            {actOrder.map(actId => {
              const meta = actMeta[actId] || {};
              const count = actSceneCount(actId);
              return (
                <button key={actId} className="pw-act-tab" aria-pressed={filterActId === actId} onClick={() => toggleActFilter(actId)}>
                  <span className="pw-act-tab-dot" style={{ background: meta.color }} aria-hidden="true" />
                  {meta.label}
                  <span className="pw-act-tab-cnt" aria-label={`${count} sahne`}>{count}</span>
                </button>
              );
            })}
          </nav>
          <button
            className="pw-icon-btn pw-structure-trigger"
            aria-label="Perde yapısını düzenle"
            title="Perde yapısını düzenle"
            onClick={() => setShowStructureModal(true)}
          >
            <SlidersHorizontal size={17} aria-hidden="true" /> <span>Perde yapısı</span>
          </button>
        </div>}

        {/* AI Analiz Paneli */}
        {PLOTWORLD_SCENE_AI_ENABLED && showGapPanel && activeMain === "plot" && (
          <AiAnalysisPanel
            nodes={nodes}
            actOrder={actOrder}
            actMeta={actMeta}
            characters={characters}
            workId={workId}
            onAddScene={(actId, suggestion) => {
              setModal(createAddModal(actId, {
                title: suggestion.title,
                goal:  suggestion.goal,
              }));
            }}
            onClose={() => setShowGapPanel(false)}
          />
        )}

        {/* Aktif filtre banner */}
        {hasActiveFilters && activeMain === "plot" && (
          <div className="pw-filter-banner" role="status" aria-live="polite">
            {filterActId && (
              <>
                <span
                  className="pw-filter-dot"
                  style={{ background: actMeta[filterActId]?.color }}
                  aria-hidden="true"
                />
                <strong>{actMeta[filterActId]?.label} Perdesi</strong>
                &nbsp;·&nbsp;
                {actSceneCount(filterActId)} sahne
              </>
            )}
            {filterCharId && (
              <>
                {filterActId && (
                  <span style={{ margin: "0 8px", color: "#c4b9ad" }} aria-hidden="true">
                    +
                  </span>
                )}
                <span
                  className="pw-filter-dot"
                  style={{
                    background: characters.find(c => String(c._id) === filterCharId)?.color
                      || CHAR_PALETTE[0],
                  }}
                  aria-hidden="true"
                />
                <strong>
                  {characters.find(c => String(c._id) === filterCharId)?.name}
                </strong>
              </>
            )}
            {sceneSearch && (
              <>
                {(filterActId || filterCharId) && (
                  <span style={{ margin: "0 8px", color: "#c4b9ad" }} aria-hidden="true">·</span>
                )}
                <span>"{sceneSearch}"</span>
              </>
            )}
            <span className="pw-filter-result-count">
              {displayNodes.filter(n => !n.data.dimmed).length} sonuç
            </span>
            <button onClick={clearAllFilters} aria-label="Tüm filtreleri temizle">
              × Temizle
            </button>
          </div>
        )}

        {/* ─── PLOT BOARD ─── */}
        {activeMain === "plot" && (
          <div
            className={`pw-canvas ${connecting ? "pw-canvas--connecting" : ""}`}
            aria-label="Sahne Panosu"
            onKeyDown={handleBoardKeyDown}
          >
            <ReactFlow
              proOptions={{ hideAttribution: true }}
              ariaLabelConfig={FLOW_LABELS}
              nodes={displayNodes}
              edges={edges}
              edgeTypes={EDGE_TYPES_MAP}
              onInit={flow => { flowRef.current = flow; }}
              onNodesChange={onNodesChange}
              onNodeDragStop={onNodeDragStop}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onEdgesDelete={onEdgesDelete}
              onNodesDelete={onNodesDelete}
              onNodeClick={onNodeClick}
              onPaneClick={onPaneClick}
              nodeTypes={NODE_TYPES}
              snapToGrid
              snapGrid={[20, 20]}
              fitView
              fitViewOptions={compact && nodes.length > 0
                ? { nodes: [{ id: nodes[0].id }], maxZoom: 1, padding: { top: "16px", bottom: "68%", x: "10%" } }
                : { maxZoom: 1.15, padding: 0.22 }}
              minZoom={0.2}
              deleteKeyCode="Delete"
              style={{ background: "var(--pw-bg)" }}
              aria-label={`Sahne Panosu — ${nodes.length} sahne`}
            >
              <Background
                variant={BackgroundVariant.Dots}
                gap={24}
                size={1.15}
                color="#d9d2c7"
              />
              <Controls showInteractive={false} />
              {!compact && <MiniMap
                nodeColor={n => {
                  if (n.data?.isAlternative) return "#ca8a04";
                  return actMeta[n.data?.act]?.color || "#888";
                }}
                maskColor="var(--pw-mask)"
                style={{ background: "var(--pw-surface)" }}
                aria-label="Küçük harita"
              />}

              {/* Bağlantı modu banner */}
              {connecting && (
                <Panel position="top-center">
                  <div className="pw-connect-banner" role="status">
                    <span className="pw-connect-pulse" aria-hidden="true" />
                    Hedef sahneye tıkla
                    <button onClick={stopConnect}>İptal (Esc)</button>
                  </div>
                </Panel>
              )}

              {/* Boş durum */}
              {nodes.length === 0 && !loading && (
                <Panel position="top-center" className="pw-empty-position">
                  <div className="pw-empty-state" aria-label="Boş plot board">
                    <div className="pw-empty-icon" aria-hidden="true"><Map size={25} /></div>
                    <div className="pw-empty-title">İlk sahneni ekle</div>
                    <div className="pw-empty-sub">
                      Sahnelerini bu panoda yerleştirip birbirine bağlayabilirsin.
                    </div>
                    <button
                      className="pw-btn pw-btn--primary"
                      onClick={() => setModal(createAddModal(actOrder[0]))}
                    >
                      <Plus size={17} aria-hidden="true" /> Yeni sahne
                    </button>
                  </div>
                </Panel>
              )}
            </ReactFlow>

            {/* Detail Panel */}
            {selectedNode && !connecting && (
              <DetailPanel
                key={selectedNode.id}
                node={selectedNode}
                counts={connCounts(selectedNode.id)}
                actMeta={actMeta}
                closeRef={detailCloseRef}
                onClose={closeDetail}
                onConnect={() => startConnectFrom(selectedNode.id)}
                onEdit={() => setModal(createEditModal(selectedNode))}
                onDelete={() => handleDeleteSceneById(selectedNode.id)}
                onButterfly={() => setButterflyNode(selectedNode)}
                workId={workId}
              />
            )}
          </div>
        )}

        {PLOTWORLD_DRAW_ENABLED && activeMain === "draw" && (
          <div data-tour="plotworld-cizim-alani">
          <Suspense fallback={null}>
          <PlotDrawArea workId={workId} characters={characters}
           />
          </Suspense>
           </div>
        )}

        {activeMain === "arc" && (
          <div data-tour="plotworld-ark-panel">
          <CharacterArcPanel
            characters={characters}
            actOrder={actOrder}
            actMeta={actMeta}     
            workId={workId}       
            nodes={nodes}
            onSceneClick={sceneId => {
              setActiveMain("plot");
              const n = nodes.find(x => x.id === sceneId);
              if (n) setSelectedNode(n);
            }}
          />
          </div>
        )}
      </main>
      </div>

      {/* ─── MODALLER ─── */}

      {/* Sahne ekle/düzenle */}
      {modal && (modal.mode === "add" || modal.mode === "edit") && (
        <SceneModal
          initial={modal.mode === "edit" ? modal.node?.data : modal.prefill || null}
          isEdit={modal.mode === "edit"}
          defaultAct={modal.act || actOrder[0]}
          actOrder={actOrder}
          actMeta={actMeta}
          onSave={modal.mode === "edit" ? handleEditScene : handleAddScene}
          onClose={() => !saving && setModal(null)}
          saving={saving}
          characters={characters}
        />
      )}

      {/* Dünya girişi ekle */}
      {(modal?.mode === "add_entry" || modal?.mode === "edit_entry") && (
        <WorldEntryModal
          category={modal.category}
          initial={modal.entry}
          onFilter={modal.category === "characters" ? () => {
            toggleCharFilter(String(modal.entry._id));
            if (compact) closeSidebar();
          } : undefined}
          onManage={modal.category === "characters" ? () => navigate(`/work/${workId}/characters`) : undefined}
          onClose={() => setModal(null)}
          onSave={handleSaveEntry}
          saving={saving}
        />
      )}

      {/* Kelebek etkisi */}
      {PLOTWORLD_SCENE_AI_ENABLED && butterflyNode && (
        <ButterflyModal
          node={butterflyNode}
          edges={edges}
          nodes={nodes}
          characters={characters}
          actMeta={actMeta}
          onClose={() => setButterflyNode(null)}
        />
      )}

      {/* Perde yapısı */}
      {showStructureModal && (
        <StructureSetupModal
          currentTemplate={structure?.templateId}
          currentActs={structure?.acts}
          onSave={handleStructureSave}
          onClose={() => setShowStructureModal(false)}
          isFirstTime={!worldData?.world?.structure}
        />
      )}
       {pendingEdge && (
        <EdgeTypeSelector
          onSelect={handleEdgeTypeSelect}
          onClose={() => setPendingEdge(null)}
        />
      )}
    </div>
  );
}
