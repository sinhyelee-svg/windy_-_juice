import React, { useState, useEffect, useMemo, useRef } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Plus,
  Trash2,
  UserPlus,
  Check,
  ArrowRight,
  ArrowDown,
  Plane,
  Coffee,
  Utensils,
  Train,
  Home,
  Camera,
  ShoppingBag,
  Wallet,
  Copy,
  Info,
  X,
  Pencil
} from "lucide-react";
import { Participant, Expense, TravelCategory } from "./types";
import { calculateTransactions, formatCurrency, formatTWD, getSubjectMarker } from "./utils";
import { doc, onSnapshot, setDoc, getDocFromServer, runTransaction } from "firebase/firestore";
import { db } from "./firebase";

// 대만 타이중(Taichung) 여행 기본 초기 데이터
const INITIAL_PARTICIPANTS: Participant[] = [
  { id: "p1", name: "🌊 신혜" },
  { id: "p2", name: "🍵 지우" }
];

const INITIAL_EXPENSES: Expense[] = [
  {
    id: "e1",
    title: "타이중 그린라이프 부티크 호텔 (2박)",
    amount: 198000,
    originalAmount: 4710,
    currency: "KRW",
    payerId: "p1",
    participantIds: ["p1", "p2"],
    date: "2026-11-06",
    category: "stay",
    note: "타이중역 인근 숙소"
  },
  {
    id: "e2",
    title: "춘수당 본점 우육면 & 버블티",
    amount: 26000,
    originalAmount: 620,
    currency: "TWD",
    payerId: "p1",
    participantIds: ["p1", "p2"],
    date: "2026-11-06",
    category: "food",
    note: "버블 밀크티 발상지"
  },
  {
    id: "e3",
    title: "궁원안과 수제 아이스크림 세트",
    amount: 19500,
    originalAmount: 465,
    currency: "TWD",
    payerId: "p2",
    participantIds: ["p1", "p2"],
    date: "2026-11-07",
    category: "snack",
    note: "토핑 3가지 추가"
  },
  {
    id: "e4",
    title: "고미습지 일몰 왕복 투어 택시",
    amount: 63000,
    originalAmount: 1500,
    currency: "TWD",
    payerId: "p2",
    participantIds: ["p1", "p2"],
    date: "2026-11-07",
    category: "transport",
    note: "풍차 일몰 스팟"
  },
  {
    id: "e5",
    title: "봉갑 야시장 지파이 & 고구마볼",
    amount: 32000,
    originalAmount: 760,
    currency: "TWD",
    payerId: "p1",
    participantIds: ["p1", "p2"],
    date: "2026-11-07",
    category: "food",
    note: "야시장 먹거리 투어"
  }
];

// 카테고리 설정: 항공료, 숙박비, 식비(디폴트), 간식비, 교통비, 관광/명소, 쇼핑/선물, 기타
const CATEGORIES: {
  id: TravelCategory;
  label: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}[] = [
  { id: "flight", label: "항공료", icon: Plane },
  { id: "stay", label: "숙박비", icon: Home },
  { id: "food", label: "식비", icon: Utensils },
  { id: "snack", label: "간식비", icon: Coffee },
  { id: "transport", label: "교통비", icon: Train },
  { id: "sightseeing", label: "관광/명소", icon: Camera },
  { id: "shopping", label: "쇼핑/선물", icon: ShoppingBag },
  { id: "etc", label: "기타", icon: Wallet }
];

type SheetTab = "main" | "ledger" | "analytics";

const getRoomIdFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  const room = params.get("room");
  return room ? room.trim() : "taichung_trip_2026";
};

// 고정 환율 기준 (1 TWD = 42 KRW)
const DEFAULT_EXCHANGE_RATE = 42;

export default function App() {
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [completedTransactions, setCompletedTransactions] = useState<{ [key: string]: boolean }>({});
  const [loading, setLoading] = useState(true);

  // 시트 폴더 탭 상태
  const [activeTab, setActiveTab] = useState<SheetTab>("main");

  // 환율 설정
  const [exchangeRate, setExchangeRate] = useState<number>(DEFAULT_EXCHANGE_RATE);
  const [showExchangeEditor, setShowExchangeEditor] = useState(false);
  const [exchangeRateDraft, setExchangeRateDraft] = useState<string>(String(DEFAULT_EXCHANGE_RATE));
  const lastMilkTeaTapRef = useRef<number>(0);

  // 참가자 추가 입력 상태
  const [showAddParticipant, setShowAddParticipant] = useState(false);
  const [newParticipantName, setNewParticipantName] = useState("");

  // 새 지출 양식 상태 (디폴트 카테고리: 식비 "food")
  const [expenseTitle, setExpenseTitle] = useState("");
  const [expenseInputCurrency, setExpenseInputCurrency] = useState<"KRW" | "TWD">("KRW");
  const [expenseRawAmount, setExpenseRawAmount] = useState<number | "">("");
  const [expenseCategory, setExpenseCategory] = useState<TravelCategory>("food");
  const [expensePayerId, setExpensePayerId] = useState("");
  const [expenseSharers, setExpenseSharers] = useState<string[]>([]);
  const [expenseDate, setExpenseDate] = useState(() => {
    const today = new Date();
    return today.toISOString().split("T")[0];
  });
  const [expenseNote, setExpenseNote] = useState("");

  // 지출 내역 수정 모달 상태
  const [editingExpense, setEditingExpense] = useState<{
    id: string;
    title: string;
    currency: "KRW" | "TWD";
    rawAmount: number | "";
    category: TravelCategory;
    payerId: string;
    participantIds: string[];
    date: string;
    note: string;
  } | null>(null);

  // 지출 내역 필터
  const [selectedFilterCategory, setSelectedFilterCategory] = useState<string>("all");

  // 복사 완료 피드백 상태
  const [copiedSummary, setCopiedSummary] = useState(false);

  // 커스텀 토스트 알림 상태
  const [toast, setToast] = useState<{ message: string; type: "error" | "success" | "info" } | null>(null);

  // 커스텀 컨펌 모달 상태
  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    onConfirm: () => void;
  } | null>(null);

  const showToast = (message: string, type: "error" | "success" | "info" = "info") => {
    setToast({ message, type });
  };

  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 3000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const askConfirm = (title: string, message: string, onConfirm: () => void) => {
    setConfirmModal({
      isOpen: true,
      title,
      message,
      onConfirm: () => {
        onConfirm();
        setConfirmModal(null);
      }
    });
  };

  // 1. Firebase 실시간 데이터 구독 및 안전한 1회성 초기화 (기존 데이터 덮어쓰기 방지)
  useEffect(() => {
    const roomId = getRoomIdFromUrl();
    const docRef = doc(db, "rooms", roomId);
    const backupKey = `trip_room_backup_${roomId}`;
    let isMounted = true;

    // 로컬 백업이 있으면 즉시 복원하여 깜빡임 방지 (이후 서버 스냅샷으로 최신 동기화)
    try {
      const cached = localStorage.getItem(backupKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed.participants)) setParticipants(parsed.participants);
        if (Array.isArray(parsed.expenses)) setExpenses(parsed.expenses);
        if (parsed.completedTransactions) setCompletedTransactions(parsed.completedTransactions);
        if (typeof parsed.exchangeRate === "number") setExchangeRate(parsed.exchangeRate);
      }
    } catch {
      // ignore localStorage parse error
    }

    // 서버 기준 문서 존재 여부를 확인한 뒤 없을 때만 트랜잭션으로 초기 데이터 생성
    const ensureRoomExistsOnServer = async () => {
      try {
        const serverSnap = await getDocFromServer(docRef);
        if (!serverSnap.exists()) {
          await runTransaction(db, async (transaction) => {
            const txSnap = await transaction.get(docRef);
            if (!txSnap.exists()) {
              transaction.set(docRef, {
                participants: INITIAL_PARTICIPANTS,
                expenses: INITIAL_EXPENSES,
                completedTransactions: {},
                exchangeRate: DEFAULT_EXCHANGE_RATE,
                destination: "타이중 (Taichung, Taiwan)",
                createdAt: new Date().toISOString()
              });
            }
          });
        }
      } catch (err) {
        console.error("Server room check/init failed:", err);
      }
    };

    ensureRoomExistsOnServer();

    const unsubscribe = onSnapshot(
      docRef,
      (snapshot) => {
        if (!isMounted) return;
        const fromCache = snapshot.metadata.fromCache;
        if (snapshot.exists()) {
          const data = snapshot.data();
          const nextParts = Array.isArray(data.participants) ? data.participants : [];
          const nextExps = Array.isArray(data.expenses) ? data.expenses : [];
          const nextCompleted = data.completedTransactions || {};
          const nextRate = typeof data.exchangeRate === "number" ? data.exchangeRate : DEFAULT_EXCHANGE_RATE;

          setParticipants(nextParts);
          setExpenses(nextExps);
          setCompletedTransactions(nextCompleted);
          setExchangeRate(nextRate);
          setLoading(false);

          try {
            localStorage.setItem(
              backupKey,
              JSON.stringify({
                participants: nextParts,
                expenses: nextExps,
                completedTransactions: nextCompleted,
                exchangeRate: nextRate
              })
            );
          } catch {
            // ignore quota errors
          }
        } else if (!fromCache) {
          // 서버에도 문서가 없을 때만 로딩 종료
          setLoading(false);
        }
      },
      (error) => {
        console.error("Firestore sync error:", error);
        showToast("데이터 동기화 중 오류가 발생했습니다.", "error");
        if (isMounted) setLoading(false);
      }
    );

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, []);

  // 2. 참여자 목록 변경 시 결제자 자동 지정 ("🌊 신혜" 우선)
  useEffect(() => {
    if (participants.length > 0) {
      if (!expensePayerId || !participants.some((p) => p.id === expensePayerId)) {
        const defaultPayer = participants.find((p) => p.name.includes("신혜")) || participants[0];
        setExpensePayerId(defaultPayer.id);
      }
      setExpenseSharers((prev) => {
        const activeIds = participants.map((p) => p.id);
        const validSharers = prev.filter((id) => activeIds.includes(id));
        return validSharers.length > 0 ? validSharers : activeIds;
      });
    }
  }, [participants, expensePayerId]);

  // Firestore undefined 제거 및 안전한 상태 저장 헬퍼
  const syncRoomData = async (
    newParts: Participant[],
    newExps: Expense[],
    newCompleted: { [key: string]: boolean },
    newRate?: number
  ) => {
    const roomId = getRoomIdFromUrl();
    const docRef = doc(db, "rooms", roomId);
    const rateToSave = newRate ?? exchangeRate;

    // 로컬 백업 즉시 갱신
    try {
      localStorage.setItem(
        `trip_room_backup_${roomId}`,
        JSON.stringify({
          participants: newParts,
          expenses: newExps,
          completedTransactions: newCompleted,
          exchangeRate: rateToSave
        })
      );
    } catch {
      // ignore localStorage errors
    }

    // undefined 필드를 완전히 제거하여 Firestore 거부 에러 방지
    const cleanExpenses = newExps.map((exp) => {
      const cleaned: Record<string, unknown> = {
        id: exp.id,
        title: exp.title,
        amount: Number(exp.amount) || 0,
        payerId: exp.payerId,
        participantIds: Array.isArray(exp.participantIds) ? exp.participantIds : [],
        date: exp.date
      };
      if (exp.originalAmount !== undefined && exp.originalAmount !== null) {
        cleaned.originalAmount = Number(exp.originalAmount);
      }
      if (exp.currency) cleaned.currency = exp.currency;
      if (exp.category) cleaned.category = exp.category;
      if (exp.note) cleaned.note = exp.note;
      return cleaned;
    });

    try {
      await setDoc(
        docRef,
        {
          participants: newParts,
          expenses: cleanExpenses,
          completedTransactions: newCompleted,
          exchangeRate: rateToSave,
          lastUpdated: new Date().toISOString()
        },
        { merge: true }
      );
    } catch (err) {
      console.error("Firestore save failed:", err);
      showToast("서버 저장에 실패했습니다. 네트워크 연결을 확인해주세요.", "error");
    }
  };

  // 여행 친구 추가
  const handleAddParticipant = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newParticipantName.trim();
    if (!trimmed) {
      showToast("친구 이름을 입력해주세요.", "error");
      return;
    }
    if (participants.some((p) => p.name === trimmed)) {
      showToast("이미 등록된 여행 친구 이름입니다.", "error");
      return;
    }

    const newParticipant: Participant = {
      id: "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: trimmed
    };

    const nextParticipants = [...participants, newParticipant];
    setParticipants(nextParticipants);
    setExpenseSharers((prev) => [...prev, newParticipant.id]);
    setNewParticipantName("");
    setShowAddParticipant(false);

    await syncRoomData(nextParticipants, expenses, completedTransactions);
    showToast(`'${trimmed}'님이 추가되었습니다.`, "success");
  };

  // 여행 친구 삭제
  const handleRemoveParticipant = (id: string, name: string) => {
    const hasExpenses = expenses.some((e) => e.payerId === id || e.participantIds.includes(id));
    if (hasExpenses) {
      showToast(`'${name}'님의 지출 내역이나 분담 기록이 있어 삭제할 수 없습니다.`, "error");
      return;
    }

    askConfirm(
      "여행 동행자 삭제",
      `'${name}'님을 여행 명단에서 삭제하시겠습니까?`,
      async () => {
        const nextParticipants = participants.filter((p) => p.id !== id);
        setParticipants(nextParticipants);
        await syncRoomData(nextParticipants, expenses, completedTransactions);
        showToast(`'${name}'님이 삭제되었습니다.`, "info");
      }
    );
  };

  // 원화 저장 금액 계산 (NT$는 원화로 환산하지 않고 0으로 저장, originalAmount에 NT$ 유지)
  const calculatedKrwAmount = useMemo(() => {
    if (typeof expenseRawAmount !== "number" || expenseRawAmount <= 0) return 0;
    if (expenseInputCurrency === "TWD") {
      return 0;
    }
    return Math.round(expenseRawAmount);
  }, [expenseRawAmount, expenseInputCurrency]);

  // 새 지출 추가
  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    const titleTrimmed = expenseTitle.trim();
    if (!titleTrimmed) {
      showToast("지출 항목명을 입력해주세요.", "error");
      return;
    }
    if (!expenseRawAmount || expenseRawAmount <= 0) {
      showToast("유효한 결제 금액을 입력해주세요.", "error");
      return;
    }
    if (!expensePayerId) {
      showToast("결제한 친구를 선택해주세요.", "error");
      return;
    }
    if (expenseSharers.length === 0) {
      showToast("비용을 함께 나눌 친구를 1명 이상 선택해주세요.", "error");
      return;
    }

    const noteTrimmed = expenseNote.trim();
    const newExpense: Expense = {
      id: "e_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: titleTrimmed,
      amount: calculatedKrwAmount,
      ...(expenseInputCurrency === "TWD" ? { originalAmount: Number(expenseRawAmount) } : {}),
      currency: expenseInputCurrency,
      payerId: expensePayerId,
      participantIds: expenseSharers,
      date: expenseDate || new Date().toISOString().split("T")[0],
      category: expenseCategory,
      ...(noteTrimmed ? { note: noteTrimmed } : {})
    };

    const nextExpenses = [newExpense, ...expenses];
    setExpenses(nextExpenses);
    setExpenseTitle("");
    setExpenseRawAmount("");
    setExpenseNote("");
    setExpenseCategory("food"); // 디폴트 식비로 리셋

    await syncRoomData(participants, nextExpenses, completedTransactions);
    showToast(`'${titleTrimmed}' 지출이 등록되었습니다.`, "success");
  };

  // 지출 항목 수정 모달 열기
  const handleOpenEditExpense = (expense: Expense) => {
    const isTwd = expense.currency === "TWD";
    const twdValue = Number(expense.originalAmount ?? expense.amount) || 0;
    setEditingExpense({
      id: expense.id,
      title: expense.title,
      currency: isTwd ? "TWD" : "KRW",
      rawAmount: isTwd ? twdValue : expense.amount,
      category: expense.category || "food",
      payerId: expense.payerId,
      participantIds: expense.participantIds.length > 0 ? expense.participantIds : participants.map((p) => p.id),
      date: expense.date || new Date().toISOString().split("T")[0],
      note: expense.note || ""
    });
  };

  // 지출 항목 수정 저장
  const handleSaveEditedExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense) return;

    const titleTrimmed = editingExpense.title.trim();
    if (!titleTrimmed) {
      showToast("지출 항목명을 입력해주세요.", "error");
      return;
    }
    if (!editingExpense.rawAmount || editingExpense.rawAmount <= 0) {
      showToast("유효한 결제 금액을 입력해주세요.", "error");
      return;
    }
    if (!editingExpense.payerId) {
      showToast("결제한 친구를 선택해주세요.", "error");
      return;
    }
    if (editingExpense.participantIds.length === 0) {
      showToast("비용을 함께 나눌 친구를 1명 이상 선택해주세요.", "error");
      return;
    }

    const krwAmount =
      editingExpense.currency === "TWD" ? 0 : Math.round(Number(editingExpense.rawAmount));
    const noteTrimmed = editingExpense.note.trim();

    const updatedExpense: Expense = {
      id: editingExpense.id,
      title: titleTrimmed,
      amount: krwAmount,
      ...(editingExpense.currency === "TWD" ? { originalAmount: Number(editingExpense.rawAmount) } : {}),
      currency: editingExpense.currency,
      payerId: editingExpense.payerId,
      participantIds: editingExpense.participantIds,
      date: editingExpense.date || new Date().toISOString().split("T")[0],
      category: editingExpense.category,
      ...(noteTrimmed ? { note: noteTrimmed } : {})
    };

    const nextExpenses = expenses.map((item) => (item.id === editingExpense.id ? updatedExpense : item));
    setExpenses(nextExpenses);
    setEditingExpense(null);

    await syncRoomData(participants, nextExpenses, completedTransactions);
    showToast(`'${titleTrimmed}' 내역이 수정되었습니다.`, "success");
  };

  // 지출 항목 삭제
  const handleRemoveExpense = (id: string, title: string) => {
    askConfirm(
      "지출 기록 삭제",
      `'${title}' 지출 내역을 삭제하시겠습니까?`,
      async () => {
        const nextExpenses = expenses.filter((e) => e.id !== id);
        setExpenses(nextExpenses);
        await syncRoomData(participants, nextExpenses, completedTransactions);
        showToast(`'${title}' 내역이 삭제되었습니다.`, "info");
      }
    );
  };

  // 분담 대상자 전체 선택 / 해제 토글
  const handleToggleSelectAllSharers = () => {
    if (expenseSharers.length === participants.length) {
      setExpenseSharers([]);
    } else {
      setExpenseSharers(participants.map((p) => p.id));
    }
  };

  // 송금 완료 체크 토글
  const handleToggleTransactionCompleted = async (key: string, currentStatus: boolean) => {
    const nextCompleted = {
      ...completedTransactions,
      [key]: !currentStatus
    };
    setCompletedTransactions(nextCompleted);
    await syncRoomData(participants, expenses, nextCompleted);
  };

  // 밀크티 아이콘 더블 클릭/탭으로 환율 설정 토글
  const handleMilkTeaIconTap = () => {
    const now = Date.now();
    if (now - lastMilkTeaTapRef.current < 450) {
      lastMilkTeaTapRef.current = 0;
      setExchangeRateDraft(String(exchangeRate));
      setShowExchangeEditor((prev) => !prev);
    } else {
      lastMilkTeaTapRef.current = now;
    }
  };

  // 환율 저장
  const handleSaveExchangeRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(exchangeRateDraft);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      showToast("유효한 환율(0보다 큰 숫자)을 입력해주세요.", "error");
      return;
    }
    setExchangeRate(parsed);
    setShowExchangeEditor(false);
    await syncRoomData(participants, expenses, completedTransactions, parsed);
    showToast(`환율이 1 NT$ = ${parsed}원으로 저장되었습니다.`, "success");
  };

  // 정산 알고리즘 계산
  const transactions = useMemo(() => {
    return calculateTransactions(participants, expenses);
  }, [participants, expenses]);

  // 총 지출 및 개인별 통계 계산 (NT$ 지출은 총 지출에서 합산하지 않고 원화 지출만 집계)
  const totalSpent = useMemo(() => {
    return expenses
      .filter((item) => item.currency !== "TWD")
      .reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
  }, [expenses]);

  const perPersonAverage = useMemo(() => {
    return participants.length > 0 ? Math.round(totalSpent / participants.length) : 0;
  }, [totalSpent, participants.length]);

  // 카테고리 필터링된 지출 목록
  const filteredExpenses = useMemo(() => {
    if (selectedFilterCategory === "all") return expenses;
    return expenses.filter((e) => (e.category || "etc") === selectedFilterCategory);
  }, [expenses, selectedFilterCategory]);

  // 카테고리별 통계 계산 (항목별 보기 탭용: 원화와 NT$ 각각 합산)
  const categoryStats = useMemo(() => {
    const totals: { [key: string]: { krwAmount: number; twdAmount: number; count: number } } = {};
    CATEGORIES.forEach((c) => {
      totals[c.id] = { krwAmount: 0, twdAmount: 0, count: 0 };
    });
    expenses.forEach((e) => {
      const cat = e.category && totals[e.category] ? e.category : "etc";
      if (e.currency === "TWD") {
        totals[cat].twdAmount += Number(e.originalAmount ?? e.amount) || 0;
      } else {
        totals[cat].krwAmount += Number(e.amount) || 0;
      }
      totals[cat].count += 1;
    });
    return CATEGORIES.map((c) => ({
      ...c,
      krwAmount: totals[c.id].krwAmount,
      twdAmount: totals[c.id].twdAmount,
      count: totals[c.id].count,
      percent: totalSpent > 0 ? Math.round((totals[c.id].krwAmount / totalSpent) * 100) : 0
    })).sort(
      (a, b) =>
        b.krwAmount + b.twdAmount * exchangeRate - (a.krwAmount + a.twdAmount * exchangeRate)
    );
  }, [expenses, totalSpent, exchangeRate]);

  // 개인별 지출/부담 밸런스 맵 (원화 지출 기준)
  const participantBalances = useMemo(() => {
    const map: { [id: string]: { paid: number; shouldPay: number; net: number } } = {};
    participants.forEach((p) => {
      map[p.id] = { paid: 0, shouldPay: 0, net: 0 };
    });

    expenses.forEach((e) => {
      if (e.currency === "TWD") return;
      const amt = Number(e.amount) || 0;
      if (map[e.payerId]) {
        map[e.payerId].paid += amt;
      }
      if (e.participantIds.length > 0) {
        const share = amt / e.participantIds.length;
        e.participantIds.forEach((pid) => {
          if (map[pid]) {
            map[pid].shouldPay += share;
          }
        });
      }
    });

    Object.keys(map).forEach((id) => {
      map[id].net = Math.round(map[id].paid - map[id].shouldPay);
    });

    return map;
  }, [participants, expenses]);

  // 클립보드에 정산 결과 복사 (카톡/메신저 공유용)
  const handleCopySettlementText = () => {
    if (transactions.length === 0) {
      showToast("복사할 정산 내역이 없습니다.", "info");
      return;
    }

    let text = `[대만 타이중 여행 최종 정산 안내]\n`;
    text += `총 경비(원화): ${formatCurrency(totalSpent)}\n`;
    text += `참여 인원: ${participants.length}명 (1인 평균 ${formatCurrency(perPersonAverage)})\n\n`;
    text += `송금 정산 내역:\n`;

    transactions.forEach((t, idx) => {
      const marker = getSubjectMarker(t.fromName);
      const isDone = completedTransactions[`${t.fromId}-${t.toId}-${t.amount}`];
      text += `${idx + 1}. ${t.fromName}${marker} ${t.toName}에게 ${formatCurrency(t.amount)} 송금 (${formatTWD(t.amount / exchangeRate)}) ${isDone ? "[완료]" : "[미송금]"}\n`;
    });

    navigator.clipboard.writeText(text).then(() => {
      setCopiedSummary(true);
      showToast("정산 내역 텍스트가 클립보드에 복사되었습니다.", "success");
      setTimeout(() => setCopiedSummary(false), 2500);
    });
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#D8D8D8] flex flex-col items-center justify-center p-6 text-center">
        <div className="bg-white rounded-2xl border border-[#1A1A1A] px-10 py-8 shadow-sm">
          <p className="text-xs font-semibold tracking-wider text-[#707070] mb-2">
            대만 타이중 · 실시간 경비 정산
          </p>
          <h2 className="text-xl font-bold text-[#141414]">여행 경비 시트 불러오는 중...</h2>
        </div>
      </div>
    );
  }

  // 현재 시트 배경색 (섹션/탭에 따라 화이트 / 아이스블루 / 블러쉬핑크)
  const sheetBgClass =
    activeTab === "analytics"
      ? "bg-[#F5DCE3]"
      : activeTab === "ledger"
      ? "bg-[#EFF5F9]"
      : "bg-white";

  return (
    <div className="min-h-screen bg-[#D8D8D8] text-[#141414] py-5 sm:py-9 px-3 sm:px-6 relative">
      {/* 좌측 세로 에디토리얼 사이드 캡션 (참고 이미지 좌측 세로 텍스트 오마주) */}
      <div
        className="hidden xl:block fixed left-5 bottom-12 text-[10px] font-semibold tracking-[0.25em] text-[#9E9E9E] uppercase select-none pointer-events-none"
        style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}
      >
        TAICHUNG TRAVEL SPLIT
      </div>

      {/* 메인 아키텍처 파일 폴더 시트 컨테이너 (상단 헤더 없음) */}
      <div className="max-w-[1120px] w-full mx-auto">
        {/* 파일 폴더 상단 파스텔 탭 스트립 */}
        <div className="flex items-end gap-1 sm:gap-1.5 px-3 sm:px-6 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveTab("main")}
            className={`folder-tab px-4 sm:px-6 py-2.5 text-xs sm:text-[13px] font-bold tracking-tight whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeTab === "main"
                ? "bg-white text-[#141414] pt-3 pb-2.5 z-10"
                : "bg-[#EFEFEF] text-[#555555] hover:bg-white/80"
            }`}
          >
            HOME
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("ledger")}
            className={`folder-tab px-4 sm:px-6 py-2.5 text-xs sm:text-[13px] font-bold tracking-tight whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeTab === "ledger"
                ? "bg-[#EFF5F9] text-[#141414] pt-3 pb-2.5 z-10"
                : "bg-[#CFE0EB] text-[#2B3B47] hover:brightness-95"
            }`}
          >
            전체 지출표
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("analytics")}
            className={`folder-tab px-4 sm:px-6 py-2.5 text-xs sm:text-[13px] font-bold tracking-tight whitespace-nowrap shrink-0 transition-all cursor-pointer ${
              activeTab === "analytics"
                ? "bg-[#F5DCE3] text-[#141414] pt-3 pb-2.5 z-10"
                : "bg-[#F3D5DE] text-[#452831] hover:brightness-95"
            }`}
          >
            항목별 보기
          </button>
        </div>

        {/* 메인 시트 카드 */}
        <div
          className={`${sheetBgClass} rounded-2xl shadow-[0_8px_30px_rgba(0,0,0,0.06)] p-5 sm:p-8 lg:p-10 transition-colors duration-200`}
        >
          {/* =====================================================
              상단 타이틀 + 요약 지표 2열
              ===================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-12 border-t-[1.5px] border-b-[1.5px] border-[#1A1A1A] mb-7">
            {/* 좌측 타이틀 & 미니멀 흑백 라인아트 일러스트 */}
            <div className="lg:col-span-6 py-5 lg:pr-8 lg:border-r-[1.5px] border-[#1A1A1A] flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-semibold tracking-wider text-[#6E6E6E] mb-1.5">
                  대만 타이중 · 실시간 경비 정산
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#141414] leading-[1.2]">
                  타이중 여행 정산기
                </h1>
              </div>

              {/* 참고 이미지 스타일의 심플 흑백 잉크 라인아트 SVG (두 번 누르면 NT$ 환율 설정) */}
              <button
                type="button"
                onClick={handleMilkTeaIconTap}
                title="두 번 누르면 NT$ 환율 설정"
                aria-label="밀크티 아이콘 (두 번 누르면 NT$ 환율 설정)"
                className="shrink-0 text-[#141414] cursor-pointer select-none focus:outline-none hover:opacity-75 transition-opacity"
              >
                <svg
                  viewBox="0 0 110 90"
                  className="w-20 h-16 sm:w-24 sm:h-20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  {/* 미니멀 라인아트 트래블 버블티 컵 & 영수증 */}
                  <path d="M26 32 L32 76 L58 76 L64 32 Z" />
                  <path d="M22 32 L68 32" />
                  <path d="M45 32 L51 10 L58 10" />
                  <circle cx="38" cy="66" r="3" />
                  <circle cx="47" cy="68" r="3" />
                  <circle cx="52" cy="60" r="3" />
                  <circle cx="40" cy="57" r="2.5" />
                  {/* 여행 티켓 라인아트 */}
                  <rect x="66" y="42" width="32" height="34" rx="2" fill="#FFFFFF" />
                  <line x1="72" y1="51" x2="92" y2="51" />
                  <line x1="72" y1="58" x2="88" y2="58" />
                  <line x1="72" y1="65" x2="84" y2="65" />
                  <circle cx="90" cy="24" r="9" />
                  <path d="M87 24 L90 27 L93 24 M90 20 L90 27" />
                </svg>
              </button>
            </div>

            {/* 우측: 총 여행 경비 & 1인당 평균 경비 (컴팩트 가로 2열 + 한 줄 아래 NT$) */}
            <div className="lg:col-span-6 grid grid-cols-2 border-t-[1.5px] lg:border-t-0 border-[#1A1A1A]">
              {/* 01. 총 여행 경비 */}
              <div className="py-4 pr-4 lg:pl-6 border-r-[1.5px] border-[#1A1A1A] flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#555555]">총 여행 경비</span>
                  <span className="text-[11px] font-mono-tabular text-[#888888]">1</span>
                </div>
                <div className="mt-2">
                  <div className="text-xl sm:text-2xl font-extrabold font-mono-tabular tracking-tight text-[#141414]">
                    {formatCurrency(totalSpent)}
                  </div>
                  <div className="text-[11px] font-semibold text-[#666666] mt-0.5">
                    원화 지출 기준 (NT$ 미합산)
                  </div>
                </div>
              </div>

              {/* 02. 1인당 평균 경비 */}
              <div className="py-4 pl-4 sm:pl-6 flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#555555]">1인당 평균 경비</span>
                  <span className="text-[11px] font-mono-tabular text-[#888888]">2</span>
                </div>
                <div className="mt-2">
                  <div className="text-xl sm:text-2xl font-extrabold font-mono-tabular tracking-tight text-[#141414]">
                    {formatCurrency(perPersonAverage)}
                  </div>
                  <div className="text-[11px] font-mono-tabular font-semibold text-[#666666] mt-0.5">
                    원화 기준 · 약 {formatTWD(perPersonAverage / exchangeRate)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 밀크티 아이콘 더블 클릭/탭 시 열리는 NT$ 환율 설정 칸 */}
          <AnimatePresence>
            {showExchangeEditor && (
              <motion.form
                onSubmit={handleSaveExchangeRate}
                initial={{ opacity: 0, y: -6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                className="mb-7 bg-[#EDF5EC] border-[1.5px] border-[#1A1A1A] p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div>
                  <p className="text-xs font-bold text-[#141414]">대만 달러(NT$) 환율 설정</p>
                  <p className="text-[11px] text-[#555555] mt-0.5">
                    원화(KRW) 정산 금액의 참고 대만달러 환산 기준으로 사용됩니다.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono-tabular font-bold">1 NT$ =</span>
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    value={exchangeRateDraft}
                    onChange={(e) => setExchangeRateDraft(e.target.value)}
                    autoFocus
                    className="w-24 px-2.5 py-1.5 text-xs font-mono-tabular font-bold bg-white border-[1.5px] border-[#1A1A1A] focus:outline-none"
                  />
                  <span className="text-xs font-bold">원</span>
                  <button
                    type="submit"
                    className="ml-1 px-3 py-1.5 text-xs font-bold bg-[#141414] text-white border-[1.5px] border-[#1A1A1A] hover:bg-[#333333] cursor-pointer"
                  >
                    적용
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowExchangeEditor(false)}
                    className="ml-1 p-1.5 text-[#141414] hover:bg-black/5 rounded-full cursor-pointer"
                    aria-label="닫기"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* =====================================================
              VIEW 1: 메인 정산 시트 (타이중 정산 탭)
              ===================================================== */}
          {activeTab === "main" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
              {/* 좌측 열 (5 cols): 함께하는 여행 친구 (가로 2명) & 새 지출 입력 */}
              <div className="lg:col-span-5 space-y-6">
                {/* A. 함께하는 여행 친구 (가로 2명, 네모 안에 이모지 박스 없음) */}
                <section className="border-[1.5px] border-[#1A1A1A] bg-white">
                  <div className="px-4 py-2.5 border-b-[1.5px] border-[#1A1A1A] flex items-center justify-between bg-[#F7F7F5]">
                    <h2 className="text-xs font-extrabold tracking-tight text-[#141414]">
                      함께하는 여행 친구 ({participants.length}명)
                    </h2>
                    <button
                      type="button"
                      onClick={() => setShowAddParticipant(!showAddParticipant)}
                      className="text-xs font-bold text-[#141414] hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" strokeWidth={1.75} />
                      <span>친구 추가</span>
                    </button>
                  </div>

                  {/* 친구 추가 인라인 입력 */}
                  {showAddParticipant && (
                    <form
                      onSubmit={handleAddParticipant}
                      className="p-3 border-b border-[#1A1A1A]/20 flex gap-2 bg-[#FAFAFA]"
                    >
                      <input
                        type="text"
                        placeholder="이름 입력 (예: 민수)"
                        value={newParticipantName}
                        onChange={(e) => setNewParticipantName(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 text-xs border-[1.5px] border-[#1A1A1A] bg-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="px-3.5 py-1.5 bg-[#141414] text-white text-xs font-bold shrink-0 cursor-pointer hover:bg-[#333333]"
                      >
                        추가
                      </button>
                    </form>
                  )}

                  {/* 가로 2명 그리드 */}
                  <div className="grid grid-cols-2 divide-x-[1.5px] divide-[#1A1A1A]/15">
                    {participants.map((p, idx) => {
                      const balance = participantBalances[p.id] || { paid: 0, shouldPay: 0, net: 0 };
                      const isNetPositive = balance.net > 0;
                      const isNetZero = balance.net === 0;

                      return (
                        <div
                          key={p.id}
                          className={`px-3.5 py-3 flex items-center justify-between gap-2 ${
                            idx >= 2 ? "border-t border-[#1A1A1A]/15" : ""
                          }`}
                        >
                          <span className="font-bold text-xs sm:text-sm text-[#141414] truncate">
                            {p.name}
                          </span>

                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className={`text-[11px] font-mono-tabular font-bold ${
                                isNetZero
                                  ? "text-[#707070]"
                                  : isNetPositive
                                  ? "text-[#1A6B3C]"
                                  : "text-[#B83232]"
                              }`}
                            >
                              {isNetZero
                                ? "0원"
                                : isNetPositive
                                ? `+${formatCurrency(balance.net)}`
                                : `-${formatCurrency(Math.abs(balance.net))}`}
                            </span>

                            {participants.length > 2 && (
                              <button
                                type="button"
                                onClick={() => handleRemoveParticipant(p.id, p.name)}
                                className="text-[#999999] hover:text-[#B83232] p-0.5 cursor-pointer"
                                title="삭제"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* B. 새 여행 지출 기록하기 (아키텍처 그리드 폼) */}
                <section className="border-[1.5px] border-[#1A1A1A] bg-white">
                  <div className="px-4 py-2.5 border-b-[1.5px] border-[#1A1A1A] flex items-center justify-between bg-[#F7F7F5]">
                    <h2 className="text-xs font-extrabold tracking-tight text-[#141414]">
                      새 여행 지출 기록하기
                    </h2>
                    <span className="w-5 h-5 rounded-full border border-[#1A1A1A] flex items-center justify-center">
                      <ArrowDown className="w-3 h-3 text-[#1A1A1A]" strokeWidth={1.75} />
                    </span>
                  </div>

                  <form onSubmit={handleAddExpense} className="p-4 space-y-4">
                    {/* 1. 카테고리 선택 (항공료, 숙박비, 식비[디폴트], 간식비, 교통비, 관광/명소, 쇼핑/선물, 기타) */}
                    <div>
                      <div className="flex justify-between items-center mb-1.5">
                        <label className="text-xs font-bold text-[#141414]">카테고리</label>
                      </div>
                      <div className="grid grid-cols-4 border-t border-l border-[#1A1A1A]/25">
                        {CATEGORIES.map((cat) => {
                          const Icon = cat.icon;
                          const isSelected = expenseCategory === cat.id;
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => setExpenseCategory(cat.id)}
                              className={`flex flex-col items-center justify-center py-2.5 px-1 border-r border-b border-[#1A1A1A]/25 text-[11px] font-bold transition-colors cursor-pointer ${
                                isSelected
                                  ? "bg-[#141414] text-white"
                                  : "bg-white text-[#444444] hover:bg-[#F3F3F1]"
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5 mb-1" strokeWidth={1.6} />
                              <span className="truncate w-full text-center">{cat.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* 2. 지출 항목명 */}
                    <div>
                      <label className="block text-xs font-bold text-[#141414] mb-1">
                        지출 항목
                      </label>
                      <input
                        type="text"
                        required
                        placeholder="예: 춘수당 우육면 2인분, 택시비"
                        value={expenseTitle}
                        onChange={(e) => setExpenseTitle(e.target.value)}
                        className="w-full px-3 py-2 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none placeholder:text-[#9E9E9E] font-medium"
                      />
                    </div>

                    {/* 3. 결제 금액 & 통화 선택 */}
                    <div>
                      <div className="flex justify-between items-center mb-1">
                        <label className="text-xs font-bold text-[#141414]">결제 금액</label>
                        <div className="flex border border-[#1A1A1A] text-[11px] font-bold">
                          <button
                            type="button"
                            onClick={() => setExpenseInputCurrency("TWD")}
                            className={`px-2.5 py-0.5 transition-colors cursor-pointer ${
                              expenseInputCurrency === "TWD"
                                ? "bg-[#141414] text-white"
                                : "bg-white text-[#555555] hover:bg-[#F3F3F1]"
                            }`}
                          >
                            NT$
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpenseInputCurrency("KRW")}
                            className={`px-2.5 py-0.5 border-l border-[#1A1A1A] transition-colors cursor-pointer ${
                              expenseInputCurrency === "KRW"
                                ? "bg-[#141414] text-white"
                                : "bg-white text-[#555555] hover:bg-[#F3F3F1]"
                            }`}
                          >
                            KRW
                          </button>
                        </div>
                      </div>

                      <div className="relative">
                        <input
                          type="number"
                          required
                          min="1"
                          placeholder={expenseInputCurrency === "TWD" ? "예: 620" : "예: 26000"}
                          value={expenseRawAmount}
                          onChange={(e) => {
                            const val = e.target.value;
                            setExpenseRawAmount(val === "" ? "" : Number(val));
                          }}
                          className="w-full pl-3 pr-14 py-2 text-sm font-mono-tabular font-bold border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none text-[#141414]"
                        />
                        <span className="absolute right-3 top-2.5 text-xs font-mono-tabular font-bold text-[#666666]">
                          {expenseInputCurrency === "TWD" ? "NT$" : "원"}
                        </span>
                      </div>

                      {expenseInputCurrency === "TWD" ? (
                        <div className="mt-1.5 px-3 py-1.5 bg-[#F5F5F3] border border-[#1A1A1A]/15 text-[11px] flex items-center justify-between text-[#555555]">
                          <span>NT$ 금액 그대로 기록</span>
                          <span className="font-semibold text-[#141414]">
                            총 지출 제외 · 항목별 보기에만 합산
                          </span>
                        </div>
                      ) : (
                        typeof expenseRawAmount === "number" &&
                        expenseRawAmount > 0 && (
                          <div className="mt-1.5 px-3 py-1.5 bg-[#F5F5F3] border border-[#1A1A1A]/15 text-xs flex items-center justify-between text-[#555555]">
                            <span>참고 환산 (1 NT$ = {exchangeRate}원)</span>
                            <span className="font-mono-tabular font-bold text-[#141414]">
                              {formatTWD(expenseRawAmount / exchangeRate)}
                            </span>
                          </div>
                        )
                      )}
                    </div>

                    {/* 4. 결제한 사람 */}
                    <div>
                      <label className="block text-xs font-bold text-[#141414] mb-1">
                        지출한 사람
                      </label>
                      <select
                        value={expensePayerId}
                        onChange={(e) => setExpensePayerId(e.target.value)}
                        className="w-full px-3 py-2 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none font-bold text-[#141414]"
                      >
                        {participants.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* 5. 함께 나눌 사람 */}
                    <div>
                      <div className="flex justify-between items-center mb-1.5">
                        <label className="text-xs font-bold text-[#141414]">분담 대상</label>
                        <button
                          type="button"
                          onClick={handleToggleSelectAllSharers}
                          className="text-[11px] font-bold text-[#555555] hover:text-[#141414] underline cursor-pointer"
                        >
                          {expenseSharers.length === participants.length ? "선택 해제" : "모두 선택"}
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        {participants.map((p) => {
                          const isChecked = expenseSharers.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className={`flex items-center gap-2 p-2 border text-xs font-bold cursor-pointer transition-colors ${
                                isChecked
                                  ? "bg-[#F5F5F3] border-[#1A1A1A] text-[#141414]"
                                  : "bg-white border-[#D0D0D0] text-[#888888]"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setExpenseSharers([...expenseSharers, p.id]);
                                  } else {
                                    setExpenseSharers(expenseSharers.filter((id) => id !== p.id));
                                  }
                                }}
                                className="w-3.5 h-3.5 accent-[#141414]"
                              />
                              <span className="truncate">{p.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    {/* 6. 날짜 및 간단 메모 */}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-xs font-bold text-[#141414] mb-1">
                          결제 일자
                        </label>
                        <input
                          type="date"
                          value={expenseDate}
                          onChange={(e) => setExpenseDate(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono-tabular border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-[#141414] mb-1">
                          메모 (선택)
                        </label>
                        <input
                          type="text"
                          placeholder="예: 트래블월렛"
                          value={expenseNote}
                          onChange={(e) => setExpenseNote(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none placeholder:text-[#9E9E9E]"
                        />
                      </div>
                    </div>

                    {/* 제출 버튼 */}
                    <button
                      type="submit"
                      disabled={participants.length === 0}
                      className="w-full py-3 px-4 bg-[#141414] hover:bg-[#2E2E2E] text-white font-bold text-xs flex items-center justify-between transition-colors disabled:opacity-40 cursor-pointer"
                    >
                      <span className="flex items-center gap-1.5">
                        <Plus className="w-4 h-4" />
                        <span>지출 내역 추가하기</span>
                      </span>
                      <span className="w-5 h-5 rounded-full border border-white/50 flex items-center justify-center">
                        <ArrowRight className="w-3 h-3" />
                      </span>
                    </button>
                  </form>
                </section>
              </div>

              {/* 우측 열 (7 cols): FINAL SETTLEMENT & 상세 지출 내역 */}
              <div className="lg:col-span-7 space-y-6">
                {/* C. FINAL SETTLEMENT (참고 이미지 Section 4/5 스타일의 아키텍처 정산 패널) */}
                <section className="border-[1.5px] border-[#1A1A1A] bg-[#FAF6E8]">
                  <div className="px-5 py-3.5 border-b-[1.5px] border-[#1A1A1A] flex flex-wrap items-center justify-between gap-3 bg-[#F8EDBE]">
                    <div>
                      <p className="text-[10px] font-mono-tabular font-bold tracking-widest uppercase text-[#55503A]">
                        Final Settlement
                      </p>
                      <h3 className="text-base sm:text-lg font-extrabold tracking-tight text-[#141414]">
                        최종 송금 정산 안내
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={handleCopySettlementText}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-white border-[1.5px] border-[#1A1A1A] hover:bg-[#141414] hover:text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                    >
                      {copiedSummary ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>복사 완료</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>정산 내역 복사</span>
                        </>
                      )}
                    </button>
                  </div>

                  {/* 정산 행 리스트 */}
                  <div className="divide-y-[1.5px] divide-[#1A1A1A]">
                    {transactions.length === 0 ? (
                      <div className="p-8 text-center text-xs text-[#555555] bg-white">
                        {expenses.length === 0
                          ? "등록된 지출 내역이 없습니다. 왼쪽에서 지출을 추가해주세요."
                          : expenses.every((e) => e.currency === "TWD")
                          ? "정산할 원화(KRW) 지출 내역이 없습니다. (NT$ 지출은 항목별 보기에서 합산됩니다)"
                          : "모두 정확히 정산되어 보낼 정산금이 없습니다."}
                      </div>
                    ) : (
                      transactions.map((t) => {
                        const key = `${t.fromId}-${t.toId}-${t.amount}`;
                        const isChecked = completedTransactions[key] || false;
                        const marker = getSubjectMarker(t.fromName); // 받침 있으면 "이", 없으면 "가"
                        const twdEquiv = Math.round(t.amount / exchangeRate);

                        return (
                          <div
                            key={key}
                            onClick={() => handleToggleTransactionCompleted(key, isChecked)}
                            className={`px-5 py-4 flex items-center justify-between gap-4 cursor-pointer transition-colors ${
                              isChecked ? "bg-[#F0EFEA] opacity-55" : "bg-white hover:bg-[#FCFBF6]"
                            }`}
                          >
                            {/* 송금자 + 조사(이/가) -> 수취자 + 에게 */}
                            <div className="flex flex-wrap items-center gap-1.5 text-sm sm:text-base">
                              <span
                                className={`font-extrabold tracking-tight ${
                                  isChecked ? "line-through text-[#777777]" : "text-[#141414]"
                                }`}
                              >
                                {t.fromName}
                              </span>
                              <span className="font-bold text-[#555555] text-sm">{marker}</span>
                              <ArrowRight className="w-3.5 h-3.5 text-[#888888] mx-0.5 shrink-0" />
                              <span
                                className={`font-extrabold tracking-tight ${
                                  isChecked ? "line-through text-[#777777]" : "text-[#141414]"
                                }`}
                              >
                                {t.toName}
                              </span>
                              <span className="font-medium text-[#555555] text-sm">에게</span>
                            </div>

                            {/* 금액 및 완료 원형 버튼 */}
                            <div className="flex items-center gap-4 shrink-0">
                              <div className="text-right">
                                <div
                                  className={`font-mono-tabular text-base sm:text-lg font-extrabold tracking-tight ${
                                    isChecked ? "line-through text-[#777777]" : "text-[#141414]"
                                  }`}
                                >
                                  {formatCurrency(t.amount)}
                                </div>
                                <div className="text-[11px] font-mono-tabular font-semibold text-[#666666]">
                                  {formatTWD(twdEquiv)}
                                </div>
                              </div>

                              <div
                                className={`w-7 h-7 rounded-full border-[1.5px] border-[#1A1A1A] flex items-center justify-center transition-colors ${
                                  isChecked
                                    ? "bg-[#141414] text-white"
                                    : "bg-white text-transparent hover:bg-[#F3F3F1]"
                                }`}
                                title={isChecked ? "완료됨 (클릭하여 취소)" : "완료 표시"}
                              >
                                <Check className="w-3.5 h-3.5" strokeWidth={2.5} />
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {transactions.length > 0 && (
                    <div className="px-5 py-2.5 border-t-[1.5px] border-[#1A1A1A] bg-[#FAF6E8] text-[11px] text-[#55503A] flex items-center justify-between">
                      <span>항목을 클릭하면 송금 완료 상태로 체크됩니다.</span>
                      <span className="font-mono-tabular">1 NT$ = {exchangeRate}원</span>
                    </div>
                  )}
                </section>

                {/* D. 상세 지출 내역 (참고 이미지 Section 4 가로 라인 스택 구조) */}
                <section className="border-[1.5px] border-[#1A1A1A] bg-white">
                  <div className="px-5 py-3 border-b-[1.5px] border-[#1A1A1A] flex flex-wrap items-center justify-between gap-2 bg-[#F7F7F5]">
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-extrabold text-[#141414]">상세 지출 내역</h3>
                      <span className="text-xs font-mono-tabular text-[#666666]">
                        · {filteredExpenses.length}건
                      </span>
                    </div>

                    {/* 카테고리 필터 */}
                    <div className="flex items-center gap-1 overflow-x-auto max-w-full scrollbar-none text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() => setSelectedFilterCategory("all")}
                        className={`px-2 py-1 border transition-colors cursor-pointer ${
                          selectedFilterCategory === "all"
                            ? "bg-[#141414] text-white border-[#141414]"
                            : "bg-white text-[#555555] border-[#CCCCCC] hover:border-[#1A1A1A]"
                        }`}
                      >
                        전체
                      </button>
                      {CATEGORIES.map((cat) => (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() => setSelectedFilterCategory(cat.id)}
                          className={`px-2 py-1 border whitespace-nowrap transition-colors cursor-pointer ${
                            selectedFilterCategory === cat.id
                              ? "bg-[#141414] text-white border-[#141414]"
                              : "bg-white text-[#555555] border-[#CCCCCC] hover:border-[#1A1A1A]"
                          }`}
                        >
                          {cat.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 지출 목록 행 */}
                  {filteredExpenses.length === 0 ? (
                    <div className="text-center py-12 text-xs text-[#707070]">
                      해당 카테고리의 지출 내역이 없습니다.
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E2E2E2] max-h-[460px] overflow-y-auto">
                      {filteredExpenses.map((expense) => {
                        const payer = participants.find((p) => p.id === expense.payerId);
                        const payerName = payer ? payer.name : "알 수 없음";
                        const catMeta = CATEGORIES.find((c) => c.id === expense.category) || CATEGORIES[7];
                        const CatIcon = catMeta.icon;
                        const sharerNames = expense.participantIds
                          .map((id) => participants.find((p) => p.id === id)?.name)
                          .filter(Boolean);

                        return (
                          <div
                            key={expense.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-[#FAFAFA] transition-colors"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <CatIcon
                                className="w-4 h-4 text-[#141414] shrink-0 mt-0.5"
                                strokeWidth={1.6}
                              />
                              <div className="min-w-0">
                                <div className="font-bold text-sm text-[#141414] truncate">
                                  {expense.title}
                                </div>
                                {/* 깔끔한 타이포그래피 메타데이터 (네모 박스 / '모두 함께 N빵' 제거) */}
                                <div className="text-xs text-[#666666] mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-[#141414]">{catMeta.label}</span>
                                  <span>·</span>
                                  <span>결제: {payerName}</span>
                                  {sharerNames.length < participants.length && (
                                    <>
                                      <span>·</span>
                                      <span>{sharerNames.join(", ")} 분담</span>
                                    </>
                                  )}
                                  {expense.note && (
                                    <>
                                      <span>·</span>
                                      <span>{expense.note}</span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span className="font-mono-tabular text-[11px]">{expense.date}</span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 shrink-0 text-right">
                              <div>
                                {expense.currency === "TWD" ? (
                                  <>
                                    <div className="font-mono-tabular font-bold text-sm text-[#141414]">
                                      {formatTWD(Number(expense.originalAmount ?? expense.amount) || 0)}
                                    </div>
                                    <div className="text-[11px] text-[#666666]">
                                      환전 NT$ 지출
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="font-mono-tabular font-bold text-sm text-[#141414]">
                                      {formatCurrency(expense.amount)}
                                    </div>
                                    <div className="font-mono-tabular text-[11px] text-[#666666]">
                                      원화 지출
                                    </div>
                                  </>
                                )}
                              </div>

                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditExpense(expense)}
                                  className="text-[#AAAAAA] hover:text-[#141414] p-1 transition-colors cursor-pointer"
                                  title="지출 수정"
                                >
                                  <Pencil className="w-3.5 h-3.5" strokeWidth={1.6} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveExpense(expense.id, expense.title)}
                                  className="text-[#AAAAAA] hover:text-[#B83232] p-1 transition-colors cursor-pointer"
                                  title="지출 삭제"
                                >
                                  <Trash2 className="w-4 h-4" strokeWidth={1.6} />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* =====================================================
              VIEW 2: 전체 지출표 탭 (Section 4 스타일 고밀도 리스트)
              ===================================================== */}
          {activeTab === "ledger" && (
            <div className="border-[1.5px] border-[#1A1A1A] bg-white">
              <div className="px-5 py-3.5 border-b-[1.5px] border-[#1A1A1A] flex flex-wrap items-center justify-between gap-3 bg-[#E3EEF5]">
                <h2 className="text-base font-extrabold text-[#141414]">
                  전체 지출 내역 ({filteredExpenses.length}건)
                </h2>
                <div className="flex items-center gap-1 overflow-x-auto max-w-full scrollbar-none text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setSelectedFilterCategory("all")}
                    className={`px-2.5 py-1 border cursor-pointer ${
                      selectedFilterCategory === "all"
                        ? "bg-[#141414] text-white border-[#141414]"
                        : "bg-white text-[#444444] border-[#1A1A1A]/30"
                    }`}
                  >
                    전체
                  </button>
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedFilterCategory(cat.id)}
                      className={`px-2.5 py-1 border whitespace-nowrap cursor-pointer ${
                        selectedFilterCategory === cat.id
                          ? "bg-[#141414] text-white border-[#141414]"
                          : "bg-white text-[#444444] border-[#1A1A1A]/30"
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>

              {filteredExpenses.length === 0 ? (
                <div className="p-12 text-center text-xs text-[#666666]">
                  표시할 지출 내역이 없습니다.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b-[1.5px] border-[#1A1A1A] bg-[#F7F9FB] text-[#555555] text-xs">
                        <th className="py-2.5 px-4 font-bold">일자</th>
                        <th className="py-2.5 px-4 font-bold">분류</th>
                        <th className="py-2.5 px-4 font-bold">지출 항목</th>
                        <th className="py-2.5 px-4 font-bold">지출자</th>
                        <th className="py-2.5 px-4 font-bold text-right">원화 (KRW)</th>
                        <th className="py-2.5 px-4 font-bold text-right">대만달러 (NT$)</th>
                        <th className="py-2.5 px-3 font-bold text-center">관리</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E2E2]">
                      {filteredExpenses.map((expense) => {
                        const payer = participants.find((p) => p.id === expense.payerId);
                        const catMeta = CATEGORIES.find((c) => c.id === expense.category) || CATEGORIES[7];
                        return (
                          <tr key={expense.id} className="hover:bg-[#F7FAFC]">
                            <td className="py-3 px-4 font-mono-tabular text-xs text-[#666666] whitespace-nowrap">
                              {expense.date}
                            </td>
                            <td className="py-3 px-4 font-semibold text-xs text-[#333333] whitespace-nowrap">
                              {catMeta.label}
                            </td>
                            <td className="py-3 px-4 font-bold text-[#141414]">
                              {expense.title}
                              {expense.note && (
                                <span className="ml-2 text-xs font-normal text-[#777777]">
                                  · {expense.note}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 font-semibold whitespace-nowrap">
                              {payer ? payer.name : "-"}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular font-bold whitespace-nowrap">
                              {expense.currency === "TWD" ? (
                                <span className="text-[#AAAAAA] font-normal">-</span>
                              ) : (
                                formatCurrency(expense.amount)
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono-tabular whitespace-nowrap">
                              {expense.currency === "TWD" ? (
                                <span className="font-bold text-[#141414]">
                                  {formatTWD(Number(expense.originalAmount ?? expense.amount) || 0)}
                                </span>
                              ) : (
                                <span className="text-[#AAAAAA]">-</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditExpense(expense)}
                                  className="text-[#888888] hover:text-[#141414] p-1 cursor-pointer"
                                  title="지출 수정"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleRemoveExpense(expense.id, expense.title)}
                                  className="text-[#999999] hover:text-[#B83232] p-1 cursor-pointer"
                                  title="지출 삭제"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* =====================================================
              VIEW 3: 카테고리 분석 탭 (참고 이미지 Section 3 핑크 패널 오마주)
              ===================================================== */}
          {activeTab === "analytics" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 border-[1.5px] border-[#1A1A1A] bg-white">
              {/* 좌측 에디토리얼 요약 */}
              <div className="lg:col-span-5 p-6 sm:p-8 border-b-[1.5px] lg:border-b-0 lg:border-r-[1.5px] border-[#1A1A1A] flex flex-col justify-between bg-[#FDF6F8]">
                <div>
                  <p className="text-xs font-bold text-[#6E4954] mb-2">
                    카테고리별 경비 분포
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[#141414] leading-snug">
                    타이중 여행
                    <br />
                    항목별 지출 분석
                  </h2>
                  <p className="text-xs text-[#555555] mt-4 leading-relaxed">
                    항공료, 숙박비, 식비, 간식비 등 8개 카테고리별로 원화(KRW) 지출과
                    환전한 NT$ 합계를 각각 확인할 수 있습니다.
                  </p>
                </div>

                <div className="mt-8 pt-5 border-t border-[#1A1A1A]/20">
                  <div className="text-xs font-bold text-[#555555]">총 원화 지출 합계</div>
                  <div className="text-3xl font-extrabold font-mono-tabular text-[#141414] mt-1">
                    {formatCurrency(totalSpent)}
                  </div>
                  <div className="text-[11px] font-semibold text-[#6E4954] mt-1">
                    NT$ 지출은 총 지출에서 제외되며 오른쪽 각 항목에 합산됩니다.
                  </div>
                </div>
              </div>

              {/* 우측 스택형 수치 블록 */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2">
                {categoryStats.map((cat, idx) => {
                  const Icon = cat.icon;
                  const isLastMobile = idx === categoryStats.length - 1;
                  const isLastRowDesktop = idx >= categoryStats.length - 2;
                  return (
                    <div
                      key={cat.id}
                      className={`p-5 flex flex-col justify-between ${
                        idx % 2 === 0 ? "sm:border-r-[1.5px] sm:border-[#1A1A1A]" : ""
                      } ${
                        !isLastMobile ? "border-b-[1.5px] border-[#1A1A1A]" : ""
                      } ${
                        isLastRowDesktop ? "sm:border-b-0" : "sm:border-b-[1.5px] sm:border-[#1A1A1A]"
                      }`}
                    >
                      <div className="flex items-center text-xs font-bold text-[#555555]">
                        <span className="flex items-center gap-1.5 text-[#141414]">
                          <Icon className="w-3.5 h-3.5" strokeWidth={1.6} />
                          {cat.label}
                        </span>
                      </div>

                      <div className="mt-4 flex items-baseline justify-between gap-2">
                        <div>
                          {cat.krwAmount > 0 ? (
                            <>
                              <div className="text-2xl font-extrabold font-mono-tabular tracking-tight text-[#141414]">
                                {formatCurrency(cat.krwAmount)}
                              </div>
                              <div className="text-xs font-mono-tabular mt-0.5">
                                {cat.twdAmount > 0 ? (
                                  <span className="font-bold text-[#6E4954]">
                                    + {formatTWD(cat.twdAmount)}
                                  </span>
                                ) : (
                                  <span className="text-[#777777]">NT$ 0</span>
                                )}
                                <span className="text-[#666666]"> · {cat.count}건</span>
                              </div>
                            </>
                          ) : cat.twdAmount > 0 ? (
                            <>
                              <div className="text-2xl font-extrabold font-mono-tabular tracking-tight text-[#141414]">
                                {formatTWD(cat.twdAmount)}
                              </div>
                              <div className="text-[11px] font-mono-tabular text-[#666666] mt-0.5">
                                원화 0원 · {cat.count}건
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="text-2xl font-extrabold font-mono-tabular tracking-tight text-[#141414]">
                                0원
                              </div>
                              <div className="text-[11px] font-mono-tabular text-[#666666] mt-0.5">
                                NT$ 0 · 0건
                              </div>
                            </>
                          )}
                        </div>
                        <span className="text-sm font-extrabold font-mono-tabular text-[#141414]">
                          {cat.krwAmount > 0
                            ? `${cat.percent}%`
                            : cat.twdAmount > 0
                            ? "NT$"
                            : "0%"}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 지출 내역 수정 모달 */}
      <AnimatePresence>
        {editingExpense && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45 overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white max-w-md w-full border-[1.5px] border-[#1A1A1A] shadow-xl my-auto"
            >
              <div className="px-5 py-3.5 border-b-[1.5px] border-[#1A1A1A] flex items-center justify-between bg-[#F7F7F5]">
                <h3 className="font-extrabold text-sm text-[#141414]">지출 내역 수정</h3>
                <button
                  type="button"
                  onClick={() => setEditingExpense(null)}
                  className="text-[#555555] hover:text-[#141414] p-1 cursor-pointer"
                  aria-label="닫기"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditedExpense} className="p-5 space-y-4">
                {/* 카테고리 */}
                <div>
                  <label className="block text-xs font-bold text-[#141414] mb-1.5">카테고리</label>
                  <div className="grid grid-cols-4 border-t border-l border-[#1A1A1A]/25">
                    {CATEGORIES.map((cat) => {
                      const Icon = cat.icon;
                      const isSelected = editingExpense.category === cat.id;
                      return (
                        <button
                          key={cat.id}
                          type="button"
                          onClick={() =>
                            setEditingExpense({ ...editingExpense, category: cat.id })
                          }
                          className={`flex flex-col items-center justify-center py-2 px-1 border-r border-b border-[#1A1A1A]/25 text-[11px] font-bold transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-[#141414] text-white"
                              : "bg-white text-[#444444] hover:bg-[#F3F3F1]"
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 mb-1" strokeWidth={1.6} />
                          <span className="truncate w-full text-center">{cat.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* 지출 항목명 */}
                <div>
                  <label className="block text-xs font-bold text-[#141414] mb-1">지출 항목</label>
                  <input
                    type="text"
                    required
                    value={editingExpense.title}
                    onChange={(e) =>
                      setEditingExpense({ ...editingExpense, title: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none font-medium"
                  />
                </div>

                {/* 결제 금액 & 통화 */}
                <div>
                  <div className="flex justify-between items-center mb-1">
                    <label className="text-xs font-bold text-[#141414]">결제 금액</label>
                    <div className="flex border border-[#1A1A1A] text-[11px] font-bold">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingExpense({ ...editingExpense, currency: "TWD" })
                        }
                        className={`px-2.5 py-0.5 transition-colors cursor-pointer ${
                          editingExpense.currency === "TWD"
                            ? "bg-[#141414] text-white"
                            : "bg-white text-[#555555] hover:bg-[#F3F3F1]"
                        }`}
                      >
                        NT$
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingExpense({ ...editingExpense, currency: "KRW" })
                        }
                        className={`px-2.5 py-0.5 border-l border-[#1A1A1A] transition-colors cursor-pointer ${
                          editingExpense.currency === "KRW"
                            ? "bg-[#141414] text-white"
                            : "bg-white text-[#555555] hover:bg-[#F3F3F1]"
                        }`}
                      >
                        KRW
                      </button>
                    </div>
                  </div>
                  <div className="relative">
                    <input
                      type="number"
                      required
                      min="1"
                      value={editingExpense.rawAmount}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditingExpense({
                          ...editingExpense,
                          rawAmount: val === "" ? "" : Number(val)
                        });
                      }}
                      className="w-full pl-3 pr-14 py-2 text-sm font-mono-tabular font-bold border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none text-[#141414]"
                    />
                    <span className="absolute right-3 top-2.5 text-xs font-mono-tabular font-bold text-[#666666]">
                      {editingExpense.currency === "TWD" ? "NT$" : "원"}
                    </span>
                  </div>
                  {editingExpense.currency === "TWD" ? (
                    <div className="mt-1.5 px-3 py-1.5 bg-[#F5F5F3] border border-[#1A1A1A]/15 text-[11px] flex items-center justify-between text-[#555555]">
                      <span>NT$ 금액 그대로 기록</span>
                      <span className="font-semibold text-[#141414]">
                        총 지출 제외 · 항목별 보기에만 합산
                      </span>
                    </div>
                  ) : (
                    typeof editingExpense.rawAmount === "number" &&
                    editingExpense.rawAmount > 0 && (
                      <div className="mt-1.5 px-3 py-1.5 bg-[#F5F5F3] border border-[#1A1A1A]/15 text-xs flex items-center justify-between text-[#555555]">
                        <span>참고 환산 (1 NT$ = {exchangeRate}원)</span>
                        <span className="font-mono-tabular font-bold text-[#141414]">
                          {formatTWD(editingExpense.rawAmount / exchangeRate)}
                        </span>
                      </div>
                    )
                  )}
                </div>

                {/* 지출한 사람 */}
                <div>
                  <label className="block text-xs font-bold text-[#141414] mb-1">지출한 사람</label>
                  <select
                    value={editingExpense.payerId}
                    onChange={(e) =>
                      setEditingExpense({ ...editingExpense, payerId: e.target.value })
                    }
                    className="w-full px-3 py-2 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none font-bold text-[#141414]"
                  >
                    {participants.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 분담 대상 */}
                <div>
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-bold text-[#141414]">분담 대상</label>
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected =
                          editingExpense.participantIds.length === participants.length;
                        setEditingExpense({
                          ...editingExpense,
                          participantIds: allSelected ? [] : participants.map((p) => p.id)
                        });
                      }}
                      className="text-[11px] font-bold text-[#555555] hover:text-[#141414] underline cursor-pointer"
                    >
                      {editingExpense.participantIds.length === participants.length
                        ? "선택 해제"
                        : "모두 선택"}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {participants.map((p) => {
                      const isChecked = editingExpense.participantIds.includes(p.id);
                      return (
                        <label
                          key={p.id}
                          className={`flex items-center gap-2 p-2 border text-xs font-bold cursor-pointer transition-colors ${
                            isChecked
                              ? "bg-[#F5F5F3] border-[#1A1A1A] text-[#141414]"
                              : "bg-white border-[#D0D0D0] text-[#888888]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={(e) => {
                              const nextIds = e.target.checked
                                ? [...editingExpense.participantIds, p.id]
                                : editingExpense.participantIds.filter((id) => id !== p.id);
                              setEditingExpense({ ...editingExpense, participantIds: nextIds });
                            }}
                            className="w-3.5 h-3.5 accent-[#141414]"
                          />
                          <span className="truncate">{p.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {/* 날짜 & 메모 */}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-[#141414] mb-1">결제 일자</label>
                    <input
                      type="date"
                      value={editingExpense.date}
                      onChange={(e) =>
                        setEditingExpense({ ...editingExpense, date: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono-tabular border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-[#141414] mb-1">메모 (선택)</label>
                    <input
                      type="text"
                      value={editingExpense.note}
                      onChange={(e) =>
                        setEditingExpense({ ...editingExpense, note: e.target.value })
                      }
                      className="w-full px-2.5 py-1.5 text-xs border-[1.5px] border-[#1A1A1A]/30 focus:border-[#1A1A1A] bg-white focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#1A1A1A]/15">
                  <button
                    type="button"
                    onClick={() => setEditingExpense(null)}
                    className="px-4 py-2 border border-[#1A1A1A] text-xs font-bold text-[#141414] hover:bg-[#F3F3F1] cursor-pointer"
                  >
                    취소
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 bg-[#141414] hover:bg-[#333333] text-white text-xs font-bold cursor-pointer"
                  >
                    수정 저장
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 커스텀 컨펌 모달 */}
      <AnimatePresence>
        {confirmModal && confirmModal.isOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/45">
            <motion.div
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className="bg-white max-w-sm w-full p-6 border-[1.5px] border-[#1A1A1A] shadow-xl"
            >
              <h3 className="font-extrabold text-base text-[#141414] mb-2">{confirmModal.title}</h3>
              <p className="text-xs text-[#555555] mb-6 leading-relaxed">{confirmModal.message}</p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmModal(null)}
                  className="px-4 py-2 border border-[#1A1A1A] text-xs font-bold text-[#141414] hover:bg-[#F3F3F1] cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={confirmModal.onConfirm}
                  className="px-4 py-2 bg-[#141414] hover:bg-[#333333] text-white text-xs font-bold cursor-pointer"
                >
                  확인
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* 커스텀 토스트 알림 */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className="fixed bottom-6 right-6 z-50 px-4 py-3 text-xs font-bold bg-[#141414] text-white border border-[#141414] shadow-lg flex items-center gap-2 max-w-md"
          >
            {toast.type === "success" && <Check className="w-4 h-4 text-emerald-400" />}
            {toast.type === "error" && <Info className="w-4 h-4 text-rose-400" />}
            <span>{toast.message}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
