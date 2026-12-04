import React, { useState, useEffect, useMemo } from 'react';
import { supabase } from './supabaseClient';
import { subscribeDevicePush } from './pushManager';
import {
  Bell, Calendar, Users, ClipboardList, Plus, CheckCircle2,
  Phone, MessageSquare, Car, Cake, Clock, AlertCircle,
  Search, Trash2, Edit3, LogOut, Copy, Check, Send, RefreshCw, Contact, Sparkles, UserCheck
} from 'lucide-react';

// 앱 버전 관리 (수정할 때마다 여기 숫자만 올리면 상단 헤더에 자동 반영됨)
const APP_VERSION = 'v1.2';

// 날짜 계산 유틸
function diffDays(targetStr, baseStr) {
  if (!targetStr || !baseStr) return null;
  const t = new Date(targetStr + 'T00:00:00').getTime();
  const b = new Date(baseStr + 'T00:00:00').getTime();
  return Math.round((t - b) / (1000 * 60 * 60 * 24));
}

function addMonthsStr(dateStr, months) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function addDaysStr(dateStr, days) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// 6자리(671202) 또는 8자리(1967-12-02) 생일 파싱
function getBirthdayInfo(birthRaw, baseStr) {
  if (!birthRaw || !baseStr) return null;
  const clean = String(birthRaw).replace(/[^0-9]/g, '');
  let m = 0, day = 0;
  if (clean.length === 6) {
    m = parseInt(clean.slice(2, 4), 10);
    day = parseInt(clean.slice(4, 6), 10);
  } else if (clean.length === 8) {
    m = parseInt(clean.slice(4, 6), 10);
    day = parseInt(clean.slice(6, 8), 10);
  } else {
    return null;
  }
  if (m < 1 || m > 12 || day < 1 || day > 31) return null;

  const baseYear = parseInt(baseStr.slice(0, 4), 10);
  const mm = String(m).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  let thisYearBday = `${baseYear}-${mm}-${dd}`;
  let dDay = diffDays(thisYearBday, baseStr);
  if (dDay < 0) {
    thisYearBday = `${baseYear + 1}-${mm}-${dd}`;
    dDay = diffDays(thisYearBday, baseStr);
  }
  return { thisYearBday, dDay };
}

// vCard(.vcf) 파서
function parseVcfText(vcfText) {
  const cards = vcfText.split(/BEGIN:VCARD/i).slice(1);
  const results = [];
  for (const card of cards) {
    const fnMatch = card.match(/^FN(?:;[^:]*)?:(.*)$/m);
    const telMatch = card.match(/^TEL(?:;[^:]*)?:(.*)$/m);
    const noteMatch = card.match(/^NOTE(?:;[^:]*)?:(.*)$/m);
    const bdayMatch = card.match(/^BDAY(?:;[^:]*)?:(.*)$/m);
    if (fnMatch) {
      const rawName = fnMatch[1].trim();
      const rawPhone = telMatch ? telMatch[1].replace(/[^0-9+]/g, '').replace(/^\+82/, '0') : '';
      const formattedPhone = rawPhone.length === 11
        ? `${rawPhone.slice(0, 3)}-${rawPhone.slice(3, 7)}-${rawPhone.slice(7)}`
        : rawPhone;
      const note = noteMatch ? noteMatch[1].replace(/\\n/g, ' ').trim() : '';
      const bday = bdayMatch ? bdayMatch[1].replace(/[^0-9]/g, '').slice(0, 8) : '';
      results.push({ rawName, phone: formattedPhone, note, birth: bday });
    }
  }
  return results;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignUp, setIsSignUp] = useState(false);
  const [authMsg, setAuthMsg] = useState('');

  // CRM 상태
  const [activeTab, setActiveTab] = useState('dashboard');
  const [baseDate, setBaseDate] = useState(() => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10));
  const [customers, setCustomers] = useState([]);
  const [consultations, setConsultations] = useState([]);
  const [loadingData, setLoadingData] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('전체');
  const [toast, setToast] = useState('');

  // 모달 상태
  const [showCustomerModal, setShowCustomerModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [showTodoModal, setShowTodoModal] = useState(false);
  const [smsTarget, setSmsTarget] = useState(null);
  const [smsType, setSmsType] = useState('안부');
  const [copiedSms, setCopiedSms] = useState(false);

  // 연락처 일괄 가져오기 모달 상태
  const [showImportModal, setShowImportModal] = useState(false);
  const [filterKeyword, setFilterKeyword] = useState('고객님');
  const [stripKeyword, setStripKeyword] = useState(true);
  const [pasteText, setPasteText] = useState('');
  const [parsedContacts, setParsedContacts] = useState([]);
  const [importing, setImporting] = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setAuthLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session) fetchAllData();
  }, [session]);

  const fetchAllData = async () => {
    setLoadingData(true);
    const [custRes, todoRes] = await Promise.all([
      supabase.from('customers').select('*').order('manage_code', { ascending: true }),
      supabase.from('consultations').select('*').order('due_date', { ascending: true }),
    ]);
    if (!custRes.error) setCustomers(custRes.data || []);
    if (!todoRes.error) setConsultations(todoRes.data || []);
    setLoadingData(false);
  };

  const handleAuth = async (e) => {
    e.preventDefault();
    setAuthMsg('');
    if (isSignUp) {
      const { error } = await supabase.auth.signUp({ email, password });
      if (error) setAuthMsg(error.message);
      else setAuthMsg('회원가입 완료! 바로 로그인해 주세요.');
    } else {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setAuthMsg('로그인 실패: 이메일과 비밀번호를 확인해 주세요.');
    }
  };

  const handleEnablePush = async () => {
    try {
      const device = await subscribeDevicePush();
      showToast(`✅ [${device}] 매일 아침 08:30 자동 알림이 등록되었습니다!`);
    } catch (err) {
      alert(err.message);
    }
  };

  // 기기 연락처 선택창 호출 공통 함수 (mode: 'keyword' | 'manual')
  const openDeviceContacts = async (mode) => {
    if (!('contacts' in navigator && 'ContactsManager' in window)) {
      alert('현재 브라우저(아이폰 Safari 등)에서는 주소록 직접 열기가 제한됩니다.\n아래 [방법 ③ 아이폰 단축어 / .vcf 파일]을 이용해 주세요!');
      return;
    }
    try {
      const supportedProps = await navigator.contacts.getProperties();
      const propsToRequest = ['name', 'tel'].filter((p) => supportedProps.includes(p));
      const contacts = await navigator.contacts.select(propsToRequest, { multiple: true });

      if (!contacts || contacts.length === 0) return;

      const mapped = contacts.map((c, idx) => {
        let rawName = '';
        if (Array.isArray(c.name) && c.name.length > 0) {
          rawName = typeof c.name[0] === 'string' ? c.name[0] : (c.name[0]?.displayName || '');
        } else if (typeof c.name === 'string') {
          rawName = c.name;
        }

        let rawTel = '';
        if (Array.isArray(c.tel) && c.tel.length > 0) {
          rawTel = String(c.tel[0]).replace(/[^0-9]/g, '');
        } else if (typeof c.tel === 'string') {
          rawTel = c.tel.replace(/[^0-9]/g, '');
        }

        const phone = rawTel.length === 11
          ? `${rawTel.slice(0, 3)}-${rawTel.slice(3, 7)}-${rawTel.slice(7)}`
          : rawTel;

        return {
          rawName: rawName.trim() || `이름없음_${idx + 1}`,
          phone,
          note: '',
          birth: '',
        };
      });

      processContactList(mapped, mode === 'keyword');
    } catch (err) {
      alert('연락처 불러오기 오류: ' + err.message);
    }
  };

  // [아이폰/PC] .vcf 파일 업로드 처리
  const handleVcfFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const list = parseVcfText(ev.target.result || '');
      processContactList(list, true);
    };
    reader.readAsText(file, 'utf-8');
  };

  // [아이폰 단축어] 복사한 텍스트 파싱
  const handleParsePastedText = () => {
    if (!pasteText.trim()) return;
    const lines = pasteText.split('\n').map((l) => l.trim()).filter(Boolean);
    const list = lines.map((line) => {
      const parts = line.split(/[\/|,|\t]/).map((p) => p.trim());
      const rawName = parts[0] || '';
      const rawTel = (parts[1] || '').replace(/[^0-9]/g, '');
      const phone = rawTel.length === 11
        ? `${rawTel.slice(0, 3)}-${rawTel.slice(3, 7)}-${rawTel.slice(7)}`
        : (parts[1] || '');
      return { rawName, phone, note: parts[2] || '', birth: '' };
    });
    processContactList(list, true);
  };

  // 연락처 리스트 가공 및 중복 체크
  const processContactList = (rawList, useKeywordFilter) => {
    const kw = filterKeyword.trim();
    const existingPhones = new Set(customers.map((c) => (c.phone || '').replace(/[^0-9]/g, '')).filter(Boolean));
    const existingNames = new Set(customers.map((c) => c.name.trim()));

    const filtered = rawList
      .filter((item) => {
        if (!useKeywordFilter || !kw) return true;
        return item.rawName.replace(/\s+/g, '').includes(kw.replace(/\s+/g, ''));
      })
      .map((item) => {
        let cleanName = item.rawName;
        if (stripKeyword && kw) {
          cleanName = cleanName.replaceAll(kw, '').trim();
        }
        const cleanPhoneDigits = item.phone.replace(/[^0-9]/g, '');
        const isDuplicate =
          (cleanPhoneDigits && existingPhones.has(cleanPhoneDigits)) ||
          existingNames.has(cleanName);
        return { ...item, cleanName: cleanName || item.rawName, isDuplicate, selected: !isDuplicate };
      });

    setParsedContacts(filtered);
    if (filtered.length === 0) {
      alert(`가져온 ${rawList.length}건 중 '${kw}' 단어가 포함된 연락처가 없습니다.\n직접 고른 연락처를 그대로 넣으려면 [방법 ② 수동 등록] 버튼을 이용해 주세요.`);
    }
  };

  // 필터링된 연락처 DB 일괄 저장
  const handleConfirmBatchImport = async () => {
    const targets = parsedContacts.filter((c) => c.selected);
    if (targets.length === 0) return;

    setImporting(true);
    let nextNum = customers.length + 1;
    const rows = targets.map((t) => {
      const code = `C${String(nextNum++).padStart(3, '0')}`;
      return {
        user_id: session.user.id,
        manage_code: code,
        status: '미체결',
        name: t.cleanName,
        phone: t.phone,
        birth_raw: t.birth || null,
        family_note: t.note || null,
        last_contact_date: baseDate,
      };
    });

    const { error } = await supabase.from('customers').insert(rows);
    setImporting(false);
    if (error) {
      alert('일괄 등록 중 오류: ' + error.message);
    } else {
      showToast(`🎉 총 ${rows.length}명의 고객이 일괄 등록되었습니다!`);
      setShowImportModal(false);
      setParsedContacts([]);
      setPasteText('');
      fetchAllData();
    }
  };

  // 오늘의 비서 실시간 계산
  const dashboardData = useMemo(() => {
    const carExpiring = [];
    const birthdays = [];
    const reminders = [];
    const staleContacts = [];

    customers.forEach((c) => {
      if (c.car_expiry_date) {
        const dDay = diffDays(c.car_expiry_date, baseDate);
        if (dDay !== null && dDay >= 0 && dDay <= 30) {
          carExpiring.push({ ...c, dDay });
        }
      }

      const bInfo = getBirthdayInfo(c.birth_raw, baseDate);
      if (bInfo && bInfo.dDay >= 0 && bInfo.dDay <= 14) {
        birthdays.push({ ...c, ...bInfo });
      }

      if (c.contract_date) {
        const d3m = addMonthsStr(c.contract_date, 3);
        const diff3 = diffDays(d3m, baseDate);
        if (diff3 !== null && diff3 >= -7 && diff3 <= 7) {
          reminders.push({ ...c, remindType: '가입후 3개월 안부', targetDate: d3m, dDay: diff3, guide: '가입 감사 안부 전화 및 증권 수령 확인' });
        }
      }
      if (c.lms_consent_date) {
        const d1y = addMonthsStr(c.lms_consent_date, 12);
        const diff1y = diffDays(d1y, baseDate);
        if (diff1y !== null && diff1y >= 0 && diff1y <= 30) {
          reminders.push({ ...c, remindType: 'LMS 1년 재동의', targetDate: d1y, dDay: diff1y, guide: '법정 마케팅 수신동의 연장 알림톡 발송' });
        }
      }
      const summaryBase = c.last_summary_sent_date || c.contract_date;
      if (summaryBase) {
        const d6m = addMonthsStr(summaryBase, 6);
        const diff6 = diffDays(d6m, baseDate);
        if (diff6 !== null && diff6 >= -7 && diff6 <= 7) {
          reminders.push({ ...c, remindType: '6개월 보장요약 리마인드', targetDate: d6m, dDay: diff6, guide: '모바일 보장분석 요약 리포트 카톡 발송' });
        }
      }

      if (c.last_contact_date) {
        const elapsed = diffDays(baseDate, c.last_contact_date);
        if (elapsed !== null && elapsed >= 30) {
          staleContacts.push({ ...c, elapsed, due30: addDaysStr(c.last_contact_date, 30) });
        }
      }
    });

    const urgentTodos = consultations
      .filter((t) => !t.is_completed && t.due_date)
      .map((t) => ({ ...t, dDay: diffDays(t.due_date, baseDate) }))
      .filter((t) => t.dDay !== null && t.dDay <= 3)
      .sort((a, b) => a.dDay - b.dDay);

    return { carExpiring, birthdays, reminders, staleContacts, urgentTodos };
  }, [customers, consultations, baseDate]);

  const markContactToday = async (customerId, customerName) => {
    const { error } = await supabase
      .from('customers')
      .update({ last_contact_date: baseDate })
      .eq('id', customerId);
    if (!error) {
      showToast(`📞 ${customerName}님 마지막 접촉일이 ${baseDate}로 갱신되었습니다.`);
      fetchAllData();
    }
  };

  const toggleTodoComplete = async (todo) => {
    const { error } = await supabase
      .from('consultations')
      .update({ is_completed: !todo.is_completed })
      .eq('id', todo.id);
    if (!error) {
      showToast(todo.is_completed ? '진행중으로 되돌렸습니다.' : `✅ [${todo.customer_name}] 할 일 완료 처리!`);
      fetchAllData();
    }
  };

  const handleSaveCustomer = async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const payload = {
      user_id: session.user.id,
      manage_code: form.get('manage_code') || `C${String(customers.length + 1).padStart(3, '0')}`,
      status: form.get('status'),
      name: form.get('name'),
      phone: form.get('phone'),
      birth_raw: form.get('birth_raw'),
      address: form.get('address'),
      family_note: form.get('family_note'),
      medical_history: form.get('medical_history'),
      contract_date: form.get('contract_date') || null,
      car_expiry_date: form.get('car_expiry_date') || null,
      lms_consent_date: form.get('lms_consent_date') || null,
      last_summary_sent_date: form.get('last_summary_sent_date') || null,
      last_contact_date: form.get('last_contact_date') || baseDate,
    };

    if (editingCustomer) {
      await supabase.from('customers').update(payload).eq('id', editingCustomer.id);
      showToast(`✏️ ${payload.name}님 정보가 수정되었습니다.`);
    } else {
      await supabase.from('customers').insert(payload);
      showToast(`🎉 신규 고객 ${payload.name}님이 등록되었습니다.`);
    }
    setShowCustomerModal(false);
    setEditingCustomer(null);
    fetchAllData();
  };

  const handleDeleteCustomer = async (id, name) => {
    if (!confirm(`${name} 고객 정보를 삭제하시겠습니까?`)) return;
    await supabase.from('customers').delete().eq('id', id);
    showToast(`🗑️ ${name} 고객 삭제 완료`);
    fetchAllData();
  };

  const handleSaveTodo = async (e) => {
    e.preventDefault();
    const form = new FormData(e.target);
    const custName = form.get('customer_name');
    const matchedCust = customers.find((c) => c.name.trim() === custName.trim());

    const payload = {
      user_id: session.user.id,
      customer_id: matchedCust ? matchedCust.id : null,
      customer_name: custName,
      consult_date: form.get('consult_date') || baseDate,
      consult_type: form.get('consult_type'),
      notes: form.get('notes'),
      action_item: form.get('action_item'),
      due_date: form.get('due_date') || null,
      is_completed: false,
    };

    await supabase.from('consultations').insert(payload);
    if (matchedCust) {
      await supabase.from('customers').update({ last_contact_date: payload.consult_date }).eq('id', matchedCust.id);
    }
    showToast(`📝 ${custName}님 상담 이력 및 투두가 등록되었습니다.`);
    setShowTodoModal(false);
    fetchAllData();
  };

  const getSmsText = () => {
    if (!smsTarget) return '';
    const n = smsTarget.name;
    const templates = {
      생일: `안녕하세요 ${n}님! 한화손해보험 담당자입니다 🎂\n소중한 생일을 진심으로 축하드립니다. 늘 건강하시고 행복한 일들만 가득하시길 응원하겠습니다!`,
      안부: `안녕하세요 ${n}님, 한화손해보험 담당자입니다 😊\n일교차가 큰 요즘 건강은 잘 챙기고 계신가요? 가입하신 보험 보장 내용이나 병원비 청구하실 내역이 있으시면 언제든 편하게 연락 주세요!`,
      보장요약: `안녕하세요 ${n}님, 한화손해보험 담당자입니다 📋\n고객님께서 가입하신 보험의 핵심 보장 내역을 한눈에 보실 수 있도록 정리해 드립니다. 궁금하신 점은 언제든 말씀해 주세요!`,
      자차만기: `안녕하세요 ${n}님, 한화손해보험 담당자입니다 🚗\n고객님 자동차보험 만기일(${smsTarget.car_expiry_date || '예정'})이 다가오고 있습니다. 다이렉트 전 보험사 비교견적으로 가장 유리한 조건 안내해 드리겠습니다!`,
      LMS동의: `안녕하세요 ${n}님, 한화손해보험 담당자입니다 🔔\n법정 개인정보 및 마케팅 수신동의 1년 갱신 시점이 도래하여 안내드립니다. 앞으로도 유용한 보장 점검과 청구 안내를 빠짐없이 챙겨드리겠습니다.`,
    };
    return templates[smsType] || templates.안부;
  };

  if (authLoading) {
    return <div className="min-h-screen flex items-center justify-center bg-slate-900 text-white">로딩 중...</div>;
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white rounded-3xl shadow-2xl p-8">
          <div className="flex items-center gap-3 mb-6">
            <div className="w-12 h-12 rounded-2xl bg-orange-500 text-white font-black flex items-center justify-center text-lg">SFP</div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-extrabold text-slate-900">오늘의 비서 CRM</h1>
                <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 font-mono text-[11px] font-bold">{APP_VERSION}</span>
              </div>
              <p className="text-xs text-slate-500">PC · 아이폰 · 갤럭시 실시간 동기화 & 자동 알림</p>
            </div>
          </div>
          <form onSubmit={handleAuth} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">이메일</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="example@email.com"
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:outline-none focus:border-orange-500"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-600 mb-1">비밀번호 (6자 이상)</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-4 py-3 rounded-xl border border-slate-200 focus:outline-none focus:border-orange-500"
              />
            </div>
            {authMsg && <p className="text-xs font-semibold text-orange-600">{authMsg}</p>}
            <button type="submit" className="w-full py-3.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold shadow-lg shadow-orange-500/30 transition">
              {isSignUp ? '계정 생성하기' : '로그인'}
            </button>
          </form>
          <button
            onClick={() => { setIsSignUp(!isSignUp); setAuthMsg(''); }}
            className="w-full mt-4 text-xs text-slate-500 hover:text-slate-800 font-medium"
          >
            {isSignUp ? '이미 계정이 있으신가요? 로그인' : '처음이신가요? 10초 회원가입'}
          </button>
        </div>
      </div>
    );
  }

  const filteredCustomers = customers.filter((c) => {
    const matchStatus = statusFilter === '전체' || c.status === statusFilter;
    const q = searchTerm.toLowerCase();
    const matchQuery =
      !q ||
      c.name?.toLowerCase().includes(q) ||
      c.phone?.includes(q) ||
      c.address?.toLowerCase().includes(q) ||
      c.medical_history?.toLowerCase().includes(q);
    return matchStatus && matchQuery;
  });

  return (
    <div className="min-h-screen bg-slate-50 pb-24">
      {toast && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-sm font-semibold px-5 py-3 rounded-full shadow-xl">
          {toast}
        </div>
      )}

      <header className="bg-slate-900 text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-5xl mx-auto px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-orange-500 font-black text-xs tracking-wider">SFP CRM</span>
            <h1 className="font-bold text-base sm:text-lg">오늘의 비서</h1>
            <span className="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-orange-400 font-mono text-[11px] font-bold">
              {APP_VERSION}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleEnablePush}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold shadow transition"
            >
              <Bell className="w-3.5 h-3.5" />
              <span>이 기기 알림 켜기</span>
            </button>
            <button
              onClick={fetchAllData}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="새로고침"
            >
              <RefreshCw className={`w-4 h-4 ${loadingData ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={() => supabase.auth.signOut()}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300"
              title="로그아웃"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="bg-slate-800/90 border-t border-slate-700/70">
          <div className="max-w-5xl mx-auto px-4 py-2 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-orange-400" />
              <span className="text-slate-300 font-medium">기준일자:</span>
              <input
                type="date"
                value={baseDate}
                onChange={(e) => setBaseDate(e.target.value)}
                className="bg-slate-900 text-white font-bold px-2.5 py-1 rounded-lg border border-slate-700"
              />
            </div>
            <span className="text-slate-400 hidden sm:inline">매일 오전 08:30 스마트폰 자동 브리핑 발송</span>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pt-5 space-y-6">
        {activeTab === 'dashboard' && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between text-rose-600 mb-1">
                  <span className="text-xs font-bold">임박 Action Item</span>
                  <ClipboardList className="w-4 h-4" />
                </div>
                <div className="text-2xl font-black text-slate-900">{dashboardData.urgentTodos.length}건</div>
                <div className="text-[11px] text-slate-400 mt-0.5">3일 이내 후속 조치</div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between text-blue-600 mb-1">
                  <span className="text-xs font-bold">자차 만기 (30일)</span>
                  <Car className="w-4 h-4" />
                </div>
                <div className="text-2xl font-black text-slate-900">{dashboardData.carExpiring.length}건</div>
                <div className="text-[11px] text-slate-400 mt-0.5">비교견적 & 갱신안내</div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between text-amber-500 mb-1">
                  <span className="text-xs font-bold">생일 축하 (14일)</span>
                  <Cake className="w-4 h-4" />
                </div>
                <div className="text-2xl font-black text-slate-900">{dashboardData.birthdays.length}건</div>
                <div className="text-[11px] text-slate-400 mt-0.5">축하 문자 & 쿠폰</div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex items-center justify-between text-emerald-600 mb-1">
                  <span className="text-xs font-bold">법정/정기 리마인드</span>
                  <Bell className="w-4 h-4" />
                </div>
                <div className="text-2xl font-black text-slate-900">{dashboardData.reminders.length}건</div>
                <div className="text-[11px] text-slate-400 mt-0.5">3개월·LMS·6개월</div>
              </div>

              <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm col-span-2 sm:col-span-1">
                <div className="flex items-center justify-between text-purple-600 mb-1">
                  <span className="text-xs font-bold">30일 경과 미접촉</span>
                  <Clock className="w-4 h-4" />
                </div>
                <div className="text-2xl font-black text-slate-900">{dashboardData.staleContacts.length}건</div>
                <div className="text-[11px] text-slate-400 mt-0.5">정기 안부 터치 필요</div>
              </div>
            </div>

            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between">
                <h2 className="font-bold text-sm flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-orange-400" />
                  1. 금주 실행할 상담 후속 Action Item
                </h2>
                <button
                  onClick={() => setShowTodoModal(true)}
                  className="text-xs bg-orange-500 hover:bg-orange-600 px-3 py-1 rounded-lg font-bold"
                >
                  + 투두 추가
                </button>
              </div>
              <div className="divide-y divide-slate-100">
                {dashboardData.urgentTodos.length === 0 ? (
                  <p className="p-6 text-center text-sm text-slate-400">3일 이내 도래한 후속 할 일이 없습니다.</p>
                ) : (
                  dashboardData.urgentTodos.map((t) => (
                    <div key={t.id} className="p-4 flex items-start justify-between gap-3 hover:bg-slate-50">
                      <div className="flex items-start gap-3">
                        <button onClick={() => toggleTodoComplete(t)} className="mt-0.5 text-slate-300 hover:text-emerald-600">
                          <CheckCircle2 className="w-5 h-5" />
                        </button>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${t.dDay <= 1 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>
                              {t.dDay < 0 ? `지연 ${Math.abs(t.dDay)}일` : t.dDay === 0 ? '🔥 오늘 마감' : `D-${t.dDay}`}
                            </span>
                            <span className="font-bold text-slate-900">{t.customer_name}</span>
                            <span className="text-xs text-slate-400">({t.consult_type} · {t.due_date})</span>
                          </div>
                          <p className="text-sm font-semibold text-slate-800 mt-1">{t.action_item}</p>
                          {t.notes && <p className="text-xs text-slate-500 mt-0.5">{t.notes}</p>}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-amber-50 border-b border-amber-100 font-bold text-sm text-amber-900 flex items-center gap-2">
                  <Cake className="w-4 h-4 text-amber-500" />
                  2. 생일 축하 대상 (14일 이내)
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboardData.birthdays.length === 0 ? (
                    <p className="p-5 text-center text-xs text-slate-400">14일 이내 생일 대상 고객이 없습니다.</p>
                  ) : (
                    dashboardData.birthdays.map((b) => (
                      <div key={b.id} className="p-4 flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{b.name}</span>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-bold">
                              {b.dDay === 0 ? '🎂 오늘 생일!' : `D-${b.dDay} (${b.thisYearBday.slice(5)})`}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">{b.family_note || '가족사항 미입력'}</p>
                        </div>
                        <button
                          onClick={() => { setSmsTarget(b); setSmsType('생일'); }}
                          className="px-3 py-1.5 rounded-xl bg-amber-500 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <MessageSquare className="w-3.5 h-3.5" /> 축하문자
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-blue-50 border-b border-blue-100 font-bold text-sm text-blue-900 flex items-center gap-2">
                  <Car className="w-4 h-4 text-blue-600" />
                  3. 자동차보험 만기 도래 (30일 이내)
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboardData.carExpiring.length === 0 ? (
                    <p className="p-5 text-center text-xs text-slate-400">30일 이내 자동차보험 만기 고객이 없습니다.</p>
                  ) : (
                    dashboardData.carExpiring.map((c) => (
                      <div key={c.id} className="p-4 flex items-center justify-between">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{c.name}</span>
                            <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 font-bold">
                              D-{c.dDay} ({c.car_expiry_date})
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">다이렉트 3사 비교견적 및 갱신 안내</p>
                        </div>
                        <button
                          onClick={() => { setSmsTarget(c); setSmsType('자차만기'); }}
                          className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-bold flex items-center gap-1"
                        >
                          <Send className="w-3.5 h-3.5" /> 안내문자
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-emerald-50 border-b border-emerald-100 font-bold text-sm text-emerald-900 flex items-center gap-2">
                  <Bell className="w-4 h-4 text-emerald-600" />
                  4. 가입 안부 & 법정/보장 리마인드
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboardData.reminders.length === 0 ? (
                    <p className="p-5 text-center text-xs text-slate-400">도래한 정기 리마인드 대상이 없습니다.</p>
                  ) : (
                    dashboardData.reminders.map((r, idx) => (
                      <div key={`${r.id}-${idx}`} className="p-4 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-slate-900">{r.name}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                              {r.remindType} ({r.targetDate})
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">{r.guide}</p>
                        </div>
                        <button
                          onClick={() => markContactToday(r.id, r.name)}
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-bold shrink-0"
                        >
                          터치완료
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3 bg-purple-50 border-b border-purple-100 font-bold text-sm text-purple-900 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-purple-600" />
                  5. 마지막 접촉 후 30일 경과 고객
                </div>
                <div className="divide-y divide-slate-100">
                  {dashboardData.staleContacts.length === 0 ? (
                    <p className="p-5 text-center text-xs text-slate-400">30일 이상 미접촉 고객이 없습니다.</p>
                  ) : (
                    dashboardData.staleContacts.map((s) => (
                      <div key={s.id} className="p-4 flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900">{s.name}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-bold">
                              {s.elapsed}일 경과
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">마지막 접촉: {s.last_contact_date}</p>
                        </div>
                        <button
                          onClick={() => markContactToday(s.id, s.name)}
                          className="px-2.5 py-1.5 rounded-xl bg-purple-600 text-white text-xs font-bold shrink-0"
                        >
                          오늘접촉
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </>
        )}

        {/* 고객 마스터 DB 탭 */}
        {activeTab === 'customers' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 flex-1 min-w-[240px]">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="이름, 연락처, 주소, 병력 검색..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-white border border-slate-200 text-sm"
                  />
                </div>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-semibold"
                >
                  <option value="전체">전체 ({customers.length})</option>
                  <option value="체결">체결</option>
                  <option value="미체결">미체결</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => { setParsedContacts([]); setShowImportModal(true); }}
                  className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold shadow"
                >
                  <Contact className="w-4 h-4 text-orange-400" /> 연락처 가져오기
                </button>
                <button
                  onClick={() => { setEditingCustomer(null); setShowCustomerModal(true); }}
                  className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold shadow"
                >
                  <Plus className="w-4 h-4" /> 신규 등록
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredCustomers.length === 0 ? (
                <div className="col-span-2 bg-white p-10 rounded-2xl border border-slate-200 text-center text-slate-400 text-sm">
                  등록된 고객이 없습니다. [연락처 가져오기] 또는 [신규 등록]으로 추가해 보세요!
                </div>
              ) : (
                filteredCustomers.map((c) => (
                  <div key={c.id} className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm space-y-2.5">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-mono text-slate-400">{c.manage_code}</span>
                          <span className="font-extrabold text-base text-slate-900">{c.name}</span>
                          <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${c.status === '체결' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                            {c.status}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {c.phone || '연락처 미등록'} · 생일: {c.birth_raw || '-'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        {c.phone && (
                          <a href={`tel:${c.phone}`} className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700">
                            <Phone className="w-3.5 h-3.5" />
                          </a>
                        )}
                        <button
                          onClick={() => { setSmsTarget(c); setSmsType('안부'); }}
                          className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => { setEditingCustomer(c); setShowCustomerModal(true); }}
                          className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeleteCustomer(c.id, c.name)}
                          className="p-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {(c.medical_history || c.family_note) && (
                      <div className="text-xs bg-slate-50 p-2.5 rounded-xl space-y-1">
                        {c.medical_history && <p className="text-rose-700 font-medium">🩺 병력: {c.medical_history}</p>}
                        {c.family_note && <p className="text-slate-600">👨‍👩‍👧 가족/성향: {c.family_note}</p>}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                      <div>계약일: <strong className="text-slate-700">{c.contract_date || '-'}</strong></div>
                      <div>자차만기: <strong className="text-slate-700">{c.car_expiry_date || '-'}</strong></div>
                      <div>LMS동의: <strong className="text-slate-700">{c.lms_consent_date || '-'}</strong></div>
                      <div>최근접촉: <strong className="text-slate-700">{c.last_contact_date || '-'}</strong></div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 상담 및 투두 이력 탭 */}
        {activeTab === 'todos' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base text-slate-900">상담 및 후속 투두 전체 이력 ({consultations.length}건)</h2>
              <button
                onClick={() => setShowTodoModal(true)}
                className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold shadow"
              >
                <Plus className="w-4 h-4" /> 상담/투두 기록
              </button>
            </div>

            <div className="space-y-2.5">
              {consultations.length === 0 ? (
                <div className="bg-white p-10 rounded-2xl border border-slate-200 text-center text-slate-400 text-sm">
                  아직 기록된 상담 이력이 없습니다.
                </div>
              ) : (
                consultations.map((t) => (
                  <div
                    key={t.id}
                    className={`bg-white p-4 rounded-2xl border transition flex items-start justify-between gap-3 ${t.is_completed ? 'border-slate-100 opacity-60' : 'border-slate-200 shadow-sm'}`}
                  >
                    <div className="flex items-start gap-3">
                      <button
                        onClick={() => toggleTodoComplete(t)}
                        className={`mt-0.5 ${t.is_completed ? 'text-emerald-600' : 'text-slate-300 hover:text-emerald-600'}`}
                      >
                        <CheckCircle2 className="w-5 h-5" />
                      </button>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-extrabold text-slate-900">{t.customer_name}</span>
                          <span className="text-xs px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-semibold">{t.consult_type}</span>
                          <span className="text-xs text-slate-400">상담일: {t.consult_date}</span>
                          {t.due_date && (
                            <span className="text-xs font-bold text-orange-600">실행예정: {t.due_date}</span>
                          )}
                        </div>
                        <p className={`text-sm font-bold mt-1 ${t.is_completed ? 'line-through text-slate-400' : 'text-slate-800'}`}>
                          👉 {t.action_item}
                        </p>
                        {t.notes && <p className="text-xs text-slate-500 mt-1">{t.notes}</p>}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>

      {/* 하단 네비게이션 */}
      <nav className="fixed bottom-0 inset-x-0 bg-white border-t border-slate-200 z-30">
        <div className="max-w-5xl mx-auto grid grid-cols-3">
          <button
            onClick={() => setActiveTab('dashboard')}
            className={`py-3 flex flex-col items-center gap-1 text-xs font-bold ${activeTab === 'dashboard' ? 'text-orange-600' : 'text-slate-400'}`}
          >
            <Bell className="w-5 h-5" />
            <span>오늘의 비서</span>
          </button>
          <button
            onClick={() => setActiveTab('customers')}
            className={`py-3 flex flex-col items-center gap-1 text-xs font-bold ${activeTab === 'customers' ? 'text-orange-600' : 'text-slate-400'}`}
          >
            <Users className="w-5 h-5" />
            <span>고객 마스터 DB</span>
          </button>
          <button
            onClick={() => setActiveTab('todos')}
            className={`py-3 flex flex-col items-center gap-1 text-xs font-bold ${activeTab === 'todos' ? 'text-orange-600' : 'text-slate-400'}`}
          >
            <ClipboardList className="w-5 h-5" />
            <span>상담 및 투두</span>
          </button>
        </div>
      </nav>

      {/* 연락처 가져오기 모달 */}
      {showImportModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 space-y-4 my-8">
            <h3 className="font-extrabold text-lg text-slate-900 flex items-center gap-2">
              <Contact className="w-5 h-5 text-orange-500" />
              연락처 가져오기
            </h3>

            <div className="bg-orange-50/70 border border-orange-200 p-4 rounded-2xl space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold text-orange-900 flex items-center gap-1">
                  <Sparkles className="w-4 h-4 text-orange-500" />
                  방법 ① 키워드 포함 연락처 자동 추출
                </span>
                <input
                  type="text"
                  value={filterKeyword}
                  onChange={(e) => setFilterKeyword(e.target.value)}
                  placeholder="예: 고객님"
                  className="px-3 py-1 rounded-xl border border-orange-300 bg-white font-bold text-orange-600 w-28 text-right text-xs"
                />
              </div>

              <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={stripKeyword}
                  onChange={(e) => setStripKeyword(e.target.checked)}
                  className="rounded text-orange-500"
                />
                <span>저장할 때 이름에서 <strong>'{filterKeyword}'</strong> 호칭은 자동으로 떼고 깔끔하게 등록</span>
              </label>

              <button
                type="button"
                onClick={() => openDeviceContacts('keyword')}
                className="w-full py-2.5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-xs font-bold shadow-sm"
              >
                ✨ 전체 연락처에서 '{filterKeyword}' 포함 자동 걸러내기 (갤럭시 Chrome)
              </button>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                ※ 주소록 창이 열리면 오른쪽 위 <strong>[전체 선택] → [완료]</strong>만 누르세요. <strong>'{filterKeyword}'</strong>가 들어간 사람만 자동으로 쏙 골라냅니다.
              </p>
            </div>

            <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-2">
              <p className="text-xs font-extrabold text-slate-800 flex items-center gap-1">
                <UserCheck className="w-4 h-4 text-emerald-600" />
                방법 ② 내 연락처에서 직접 골라 수동 등록
              </p>
              <button
                type="button"
                onClick={() => openDeviceContacts('manual')}
                className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
              >
                👆 주소록에서 내가 체크한 사람 그대로 가져오기
              </button>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-100">
              <p className="text-xs font-bold text-slate-700">방법 ③ 아이폰(iOS) 단축어 붙여넣기 / .vcf 파일</p>
              <textarea
                rows={2}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder="아이폰 단축어 복사 텍스트 붙여넣기 (예: 홍길동 고객님 / 010-1234-5678)"
                className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={handleParsePastedText}
                  className="flex-1 py-2 rounded-xl bg-slate-800 text-white text-xs font-bold"
                >
                  붙여넣기 추출
                </button>
                <label className="flex-1 py-2 rounded-xl bg-slate-200 text-slate-800 text-xs font-bold text-center cursor-pointer">
                  .vcf 파일 선택
                  <input type="file" accept=".vcf,text/vcard" onChange={handleVcfFileUpload} className="hidden" />
                </label>
              </div>
            </div>

            {parsedContacts.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700">등록 대기 명단 ({parsedContacts.filter(c => c.selected).length}명 선택됨)</span>
                  <span className="text-slate-400">기존 고객 자동 제외</span>
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl">
                  {parsedContacts.map((item, idx) => (
                    <label key={idx} className="flex items-center justify-between px-3 py-2 text-xs hover:bg-slate-50 cursor-pointer">
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={() => {
                            const copy = [...parsedContacts];
                            copy[idx].selected = !copy[idx].selected;
                            setParsedContacts(copy);
                          }}
                        />
                        <span className="font-bold text-slate-900">{item.cleanName}</span>
                        <span className="text-slate-500">{item.phone}</span>
                      </div>
                      {item.isDuplicate && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 text-slate-600">이미 등록됨</span>
                      )}
                    </label>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleConfirmBatchImport}
                  className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-bold shadow"
                >
                  {importing ? '저장 중...' : `선택한 ${parsedContacts.filter(c => c.selected).length}명 DB에 일괄 저장하기`}
                </button>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold text-slate-600"
              >
                닫기
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 고객 등록/수정 모달 */}
      {showCustomerModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl w-full max-w-lg p-6 space-y-4 my-8">
            <h3 className="font-extrabold text-lg text-slate-900">
              {editingCustomer ? '고객 정보 수정' : '신규 고객 등록'}
            </h3>
            <form onSubmit={handleSaveCustomer} className="space-y-3 text-sm">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">관리번호</label>
                  <input name="manage_code" defaultValue={editingCustomer?.manage_code || `C${String(customers.length + 1).padStart(3, '0')}`} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">구분</label>
                  <select name="status" defaultValue={editingCustomer?.status || '미체결'} className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    <option value="체결">체결</option>
                    <option value="미체결">미체결</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">고객 성명 *</label>
                  <input name="name" required defaultValue={editingCustomer?.name || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">연락처</label>
                  <input name="phone" defaultValue={editingCustomer?.phone || ''} placeholder="010-0000-0000" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">생년월일 (6자리/8자리)</label>
                  <input name="birth_raw" defaultValue={editingCustomer?.birth_raw || ''} placeholder="예: 671202 또는 1967-12-02" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">주소</label>
                <input name="address" defaultValue={editingCustomer?.address || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">가족 사항 및 성향</label>
                  <input name="family_note" defaultValue={editingCustomer?.family_note || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">질병 및 병력 이력</label>
                  <input name="medical_history" defaultValue={editingCustomer?.medical_history || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">계약 체결일</label>
                  <input type="date" name="contract_date" defaultValue={editingCustomer?.contract_date || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">자동차보험 만기일</label>
                  <input type="date" name="car_expiry_date" defaultValue={editingCustomer?.car_expiry_date || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">LMS 수신 동의일</label>
                  <input type="date" name="lms_consent_date" defaultValue={editingCustomer?.lms_consent_date || ''} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">마지막 접촉일</label>
                  <input type="date" name="last_contact_date" defaultValue={editingCustomer?.last_contact_date || baseDate} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button type="button" onClick={() => setShowCustomerModal(false)} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-slate-600">
                  취소
                </button>
                <button type="submit" className="px-5 py-2.5 rounded-xl bg-orange-500 text-white font-bold">
                  저장하기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 상담 및 투두 등록 모달 */}
      {showTodoModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md p-6 space-y-4">
            <h3 className="font-extrabold text-lg text-slate-900">상담 및 후속 Action Item 등록</h3>
            <form onSubmit={handleSaveTodo} className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">고객 성명 *</label>
                  <input name="customer_name" required list="customer-names" placeholder="이름 입력 또는 선택" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                  <datalist id="customer-names">
                    {customers.map((c) => <option key={c.id} value={c.name} />)}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">상담 유형</label>
                  <select name="consult_type" className="w-full px-3 py-2 rounded-xl border border-slate-200">
                    <option value="보장분석">보장분석</option>
                    <option value="가입설계">가입설계</option>
                    <option value="기체결 리모델링">기체결 리모델링</option>
                    <option value="보험금 청구">보험금 청구</option>
                    <option value="자동차보험">자동차보험</option>
                    <option value="안부/터치">안부/터치</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">상담일자</label>
                  <input type="date" name="consult_date" defaultValue={baseDate} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">실행 예정일 (알림 D-Day) *</label>
                  <input type="date" name="due_date" required defaultValue={addDaysStr(baseDate, 1)} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">상담 내용 및 특이사항</label>
                <textarea name="notes" rows={2} placeholder="예: 3·1·1 조건 뇌심 및 간병인 설계안 제안" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">다음 해야 할 일 (Action Item) *</label>
                <input name="action_item" required placeholder="예: 비교 제안서 출력 및 방문 리마인드 연락" className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowTodoModal(false)} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-slate-600">
                  취소
                </button>
                <button type="submit" className="px-5 py-2.5 rounded-xl bg-orange-500 text-white font-bold">
                  등록하기
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 맞춤 안내 문자 모달 */}
      {smsTarget && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl w-full max-w-md p-6 space-y-4">
            <h3 className="font-extrabold text-lg text-slate-900">{smsTarget.name}님 맞춤 안내 문자</h3>
            <div className="flex flex-wrap gap-1.5">
              {['안부', '생일', '보장요약', '자차만기', 'LMS동의'].map((type) => (
                <button
                  key={type}
                  onClick={() => setSmsType(type)}
                  className={`px-3 py-1 rounded-full text-xs font-bold ${smsType === type ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600'}`}
                >
                  {type}
                </button>
              ))}
            </div>
            <textarea
              readOnly
              rows={5}
              value={getSmsText()}
              className="w-full p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm leading-relaxed"
            />
            <div className="flex justify-end gap-2">
              <button onClick={() => setSmsTarget(null)} className="px-4 py-2.5 rounded-xl bg-slate-100 font-bold text-slate-600">
                닫기
              </button>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(getSmsText());
                  setCopiedSms(true);
                  setTimeout(() => setCopiedSms(false), 2000);
                }}
                className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-slate-900 text-white font-bold"
              >
                {copiedSms ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                <span>{copiedSms ? '복사 완료!' : '문자 내용 복사'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
