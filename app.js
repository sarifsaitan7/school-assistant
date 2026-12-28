(() => {
  'use strict';

  /* =========================================================
     CONSTANTS & SCHEMA DEFINITIONS
  ========================================================= */
  const STORAGE_KEYS = {
    students: 'school_assistant_Students_Master',
    logs: 'school_assistant_Participation_Log',
    reminders: 'school_assistant_Parent_Feedback_Reminders',
    initialized: 'school_assistant_initialized',
    lastBackup: 'school_assistant_last_backup',
    geminiApiKey: 'school_assistant_gemini_api_key',
    geminiModel: 'school_assistant_gemini_model',
    syncUrl: 'school_assistant_sync_url',
    lastSynced: 'school_assistant_last_synced'
  };

  const DEFAULT_SYNC_URL =
    'https://script.google.com/macros/s/AKfycbziBrPjHy6Cl6gUZLknkhupyGMTPkb2jdunk9Ty8VNuumUMG9UyX9s9kgjXQG5xoLwTlg/exec';

  const DEFAULT_GEMINI_MODEL = 'gemini-helium';
  const GEMINI_MODELS = [
    { id: 'gemini-helium', label: 'Gemini Helium' },
    { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen' }
  ];

  const SCHOOLS = ['LHPS Bhiwani', 'LHPS Devsar', 'LHCS Bhiwani', 'LHIS'];
  const SCHOOL_CODES = {
    'LHPS Bhiwani': 'LHPSB',
    'LHPS Devsar': 'LHPSD',
    'LHCS Bhiwani': 'LHCSB',
    'LHIS': 'LHIS'
  };

  const ADMISSION_TYPES = [
    'Old',
    'New',
    'Pre-Nur',
    'Nur',
    'LKG',
    'UKG',
    '1st',
    '2nd',
    '3rd',
    '4th',
    '5th',
    '6th',
    '7th',
    '8th',
    '9th'
  ];
  const GRADES = ['A+', 'A', 'B+', 'B', 'C'];
  const TALENT_TAGS = [
    'Anchoring',
    'Drama',
    'Confidence',
    'Singing',
    'Speech',
    'PTM Activity',
    'Promotional Video',
    'Activity',
    'Speaking',
    'Club'
  ];
  const EVENTS = ['PTM', 'Anchoring', 'Classroom Video', 'Group Discussion', 'Special Event'];
  const PILLAR_ROLES = ['Performance', 'Stage Support', 'Academic Showcase', 'Creative', 'Literary'];

  const CSV_COLUMNS = [
    'Student_ID',
    'School',
    'Class_Sec',
    'Roll_No',
    'Student_Name',
    'Father_Name',
    'Admission_Type',
    'Grade',
    'Category_Status',
    'Parent_Phone',
    'Talent_Tags'
  ];

  /* =========================================================
     APPLICATION STATE
  ========================================================= */
  const state = {
    tab: 'dashboard',
    students: [],
    logs: [],
    reminders: [],
    filters: {
      search: '',
      school: '',
      classSec: '',
      category: '',
      tag: '',
      sort: 'name'
    },
    reminderFilter: 'Pending', // 'Pending' | 'Done' | 'All'
    detailStudentId: null,
    detailTab: 'logs', // 'logs' | 'reminders'
    showAddLogForm: false,
    showAddReminderForm: false,
    formTalentSelection: [],
    aiRawNote: '',
    aiManualJson: '',
    aiShowManualJson: false,
    aiLoading: false,
    aiError: '',
    aiPreview: null, // normalized parsed preview object before saving
    aiLastSaved: null, // { summary, studentId, studentName, hasReminders }
    aiListening: false,
    speechRecognition: null,
    csvImportSchool: 'LHPS Bhiwani',
    isSyncing: false,
    deferredInstallPrompt: null,
    toastTimer: null
  };

  /* =========================================================
     UTILITY HELPERS
  ========================================================= */
  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function todayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function offsetDateISO(daysOffset) {
    const dt = new Date();
    dt.setDate(dt.getDate() + daysOffset);
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseISODate(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function diffDaysFromToday(iso) {
    const target = parseISODate(iso);
    const today = parseISODate(todayISO());
    if (!target || !today) return null;
    return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  }

  function formatDisplayDate(iso) {
    const dt = parseISODate(iso);
    if (!dt) return iso || '—';
    return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function computeCategoryStatus(grade) {
    const normalized = String(grade || '').trim().toUpperCase();
    return normalized === 'C' ? 'Less performers' : 'Performers';
  }

  function sanitizeClassCode(classSec) {
    const clean = String(classSec || '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8);
    return clean || 'GEN';
  }

  function getSchoolCode(school) {
    if (SCHOOL_CODES[school]) return SCHOOL_CODES[school];
    return String(school || 'SCH')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 5) || 'SCH';
  }

  function generateStudentId(school, classSec, existingList = state.students) {
    const prefix = `${getSchoolCode(school)}-${sanitizeClassCode(classSec)}-`;
    let maxNum = 0;
    existingList.forEach((s) => {
      if (s.Student_ID && s.Student_ID.startsWith(prefix)) {
        const tail = s.Student_ID.slice(prefix.length);
        const parsed = parseInt(tail, 10);
        if (!Number.isNaN(parsed) && parsed > maxNum) maxNum = parsed;
      }
    });
    return `${prefix}${String(maxNum + 1).padStart(2, '0')}`;
  }

  function generateSeqId(prefix, existingList, field) {
    let maxNum = 0;
    existingList.forEach((item) => {
      const val = String(item[field] || '');
      if (val.startsWith(`${prefix}-`)) {
        const num = parseInt(val.slice(prefix.length + 1), 10);
        if (!Number.isNaN(num) && num > maxNum) maxNum = num;
      }
    });
    return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
  }

  function normalizePhoneDigits(phone) {
    return String(phone || '').replace(/[^\d]/g, '');
  }

  function getTelHref(phone) {
    const digits = normalizePhoneDigits(phone);
    if (!digits) return '#';
    if (digits.length === 10) return `tel:+91${digits}`;
    if (digits.startsWith('91') && digits.length === 12) return `tel:+${digits}`;
    return `tel:${digits}`;
  }

  function getWhatsAppHref(phone, studentName = '') {
    const digits = normalizePhoneDigits(phone);
    if (!digits) return '#';
    const intl = digits.length === 10 ? `91${digits}` : digits;
    const msg = studentName
      ? `Namaste, reaching out regarding ${studentName}'s school progress.`
      : 'Namaste, reaching out from school.';
    return `https://wa.me/${intl}?text=${encodeURIComponent(msg)}`;
  }

  function getInitials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function normalizeTalentTagLabel(tag) {
    const clean = String(tag || '').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    if (lower === 'activities') return 'Activity';
    const canonical = TALENT_TAGS.find((t) => t.toLowerCase() === lower);
    return canonical || clean;
  }

  function normalizeTalentTags(raw) {
    if (Array.isArray(raw)) {
      return [...new Set(raw.map(normalizeTalentTagLabel).filter(Boolean))];
    }
    if (typeof raw === 'string') {
      return [
        ...new Set(
          raw
            .split(/[,;|]/)
            .map(normalizeTalentTagLabel)
            .filter(Boolean)
        )
      ];
    }
    return [];
  }

  function getStudentById(studentId) {
    return state.students.find((s) => s.Student_ID === studentId) || null;
  }

  function getLogsForStudent(studentId) {
    return state.logs
      .filter((l) => l.Student_ID === studentId)
      .sort((a, b) => (b.Date || '').localeCompare(a.Date || '') || (b.Log_ID || '').localeCompare(a.Log_ID || ''));
  }

  function getRemindersForStudent(studentId) {
    return state.reminders
      .filter((r) => r.Student_ID === studentId)
      .sort((a, b) => {
        if (a.Status !== b.Status) return a.Status === 'Pending' ? -1 : 1;
        return (a.Reminder_Date || '').localeCompare(b.Reminder_Date || '');
      });
  }

  function getDueBadgeMeta(reminder) {
    if (reminder.Status === 'Done') {
      return {
        label: 'Done',
        classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        rank: 4
      };
    }
    const diff = diffDaysFromToday(reminder.Reminder_Date);
    if (diff === null) {
      return {
        label: 'No Date',
        classes: 'bg-slate-100 text-slate-600 border-slate-200',
        rank: 3
      };
    }
    if (diff < 0) {
      const days = Math.abs(diff);
      return {
        label: `Overdue · ${days}d`,
        classes: 'bg-rose-50 text-rose-700 border-rose-200',
        rank: 0
      };
    }
    if (diff === 0) {
      return {
        label: 'Due Today',
        classes: 'bg-amber-50 text-amber-800 border-amber-300',
        rank: 1
      };
    }
    if (diff === 1) {
      return {
        label: 'Tomorrow',
        classes: 'bg-sky-50 text-sky-700 border-sky-200',
        rank: 2
      };
    }
    return {
      label: `In ${diff}d`,
      classes: 'bg-slate-50 text-slate-600 border-slate-200',
      rank: 2
    };
  }

  function getUrgentPendingReminders() {
    return state.reminders
      .filter((r) => {
        if (r.Status !== 'Pending') return false;
        const diff = diffDaysFromToday(r.Reminder_Date);
        return diff !== null && diff <= 0;
      })
      .sort((a, b) => (a.Reminder_Date || '').localeCompare(b.Reminder_Date || ''));
  }

  function categoryBadgeHtml(category) {
    const isPerformer = category === 'Performers';
    if (isPerformer) {
      return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>Performers</span>`;
    }
    return `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200 whitespace-nowrap"><span class="w-1.5 h-1.5 rounded-full bg-rose-500"></span>Less performers</span>`;
  }

  function estimateStorageBytes() {
    let total = 0;
    Object.values(STORAGE_KEYS).forEach((key) => {
      const val = localStorage.getItem(key) || '';
      total += (key.length + val.length) * 2;
    });
    return total;
  }

  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function triggerDownload(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showToast(message, type = 'success') {
    const container = document.getElementById('toastContainer');
    const iconSvg =
      type === 'error'
        ? `<svg class="w-4 h-4 text-rose-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`
        : type === 'info'
        ? `<svg class="w-4 h-4 text-sky-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`
        : `<svg class="w-4 h-4 text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;

    container.innerHTML = `
      <div class="toast-in flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-xs font-medium shadow-lg ring-1 ring-white/10">
        ${iconSvg}
        <span>${escapeHtml(message)}</span>
      </div>
    `;

    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      container.innerHTML = '';
    }, 2800);
  }

  /* =========================================================
     SVG ICONS
  ========================================================= */
  const ICONS = {
    phone: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,
    whatsapp: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38c1.45.79 3.08 1.21 4.79 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm5.79 14.01c-.24.68-1.42 1.3-1.95 1.38-.5.08-1.13.11-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.79-4.17-4.94-4.37-.14-.2-1.18-1.57-1.18-3 0-1.42.75-2.12 1.01-2.41.27-.29.58-.36.77-.36.2 0 .39 0 .56.01.18.01.42-.07.66.5.24.58.82 2 .89 2.15.07.14.12.31.02.51-.1.19-.14.31-.29.48-.14.17-.31.38-.44.51-.14.14-.29.3-.13.59.17.29.75 1.23 1.6 1.99 1.1.98 2.02 1.28 2.31 1.43.29.14.46.12.63-.07.17-.19.72-.84.91-1.13.19-.29.39-.24.65-.14.27.1 1.69.8 1.98.94.29.14.48.22.55.34.08.12.08.7-.16 1.38z"/></svg>`,
    search: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,
    check: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    trash: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>`,
    edit: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
    close: `<svg class="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,
    plus: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    copy: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    download: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    upload: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>`,
    calendar: `<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" ry="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>`,
    bell: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
    chevronRight: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`,
    sparkle: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 5.8a2 2 0 0 0 1.3 1.3L21 12l-5.8 1.9a2 2 0 0 0-1.3 1.3L12 21l-1.9-5.8a2 2 0 0 0-1.3-1.3L3 12l5.8-1.9a2 2 0 0 0 1.3-1.3L12 3z"/></svg>`,
    mic: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>`,
    settings: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
    warning: `<svg class="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    code: `<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`,
    spinner: `<svg class="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"/></svg>`
  };

  /* =========================================================
     SEED DATA (3 realistic students, logs, 1 reminder due today)
  ========================================================= */
  function createSeedData() {
    const students = [
      {
        Student_ID: 'LHPSB-4A-01',
        School: 'LHPS Bhiwani',
        Class_Sec: '4A',
        Roll_No: '12',
        Student_Name: 'Aarav Sharma',
        Father_Name: 'Rajesh Sharma',
        Admission_Type: 'Old',
        Grade: 'A+',
        Category_Status: 'Performers',
        Parent_Phone: '9812345670',
        Talent_Tags: ['Anchoring', 'Confidence', 'Speaking']
      },
      {
        Student_ID: 'LHPSD-7E-01',
        School: 'LHPS Devsar',
        Class_Sec: '7E',
        Roll_No: '07',
        Student_Name: 'Ananya Verma',
        Father_Name: 'Suresh Verma',
        Admission_Type: 'New',
        Grade: 'B+',
        Category_Status: 'Performers',
        Parent_Phone: '9896012345',
        Talent_Tags: ['Activity', 'Club']
      },
      {
        Student_ID: 'LHCSB-3G-01',
        School: 'LHCS Bhiwani',
        Class_Sec: '3G',
        Roll_No: '19',
        Student_Name: 'Rohan Malik',
        Father_Name: 'Vikram Malik',
        Admission_Type: 'Old',
        Grade: 'C',
        Category_Status: 'Less performers',
        Parent_Phone: '9416098765',
        Talent_Tags: ['Activity']
      }
    ];

    const logs = [
      {
        Log_ID: 'LOG-001',
        Student_ID: 'LHPSB-4A-01',
        Date: offsetDateISO(-3),
        Event_or_Activity: 'Anchoring',
        Pillar_Role: 'Performance',
        Remarks: 'Hosted morning assembly welcome speech confidently without notes.'
      },
      {
        Log_ID: 'LOG-002',
        Student_ID: 'LHPSB-4A-01',
        Date: offsetDateISO(-10),
        Event_or_Activity: 'Group Discussion',
        Pillar_Role: 'Literary',
        Remarks: 'Led team summary clearly on the water conservation topic.'
      },
      {
        Log_ID: 'LOG-003',
        Student_ID: 'LHPSD-7E-01',
        Date: offsetDateISO(-5),
        Event_or_Activity: 'Classroom Video',
        Pillar_Role: 'Creative',
        Remarks: 'Presented science working model smoothly for the school video clip.'
      },
      {
        Log_ID: 'LOG-004',
        Student_ID: 'LHCSB-3G-01',
        Date: offsetDateISO(-7),
        Event_or_Activity: 'PTM',
        Pillar_Role: 'Academic Showcase',
        Remarks: 'Discussed daily reading habit and handwriting practice plan with father.'
      }
    ];

    const reminders = [
      {
        Note_ID: 'NOTE-001',
        Student_ID: 'LHCSB-3G-01',
        Date_Logged: offsetDateISO(-4),
        Feedback_Expectation: 'Father requested weekly phonics update and wants Rohan to speak at least one line in class activity.',
        Action_Needed: 'Call parent after school to share reading worksheet progress and confirm Friday practice.',
        Reminder_Date: todayISO(),
        Status: 'Pending'
      }
    ];

    return { students, logs, reminders };
  }

  /* =========================================================
     LOCALSTORAGE PERSISTENCE LAYER
  ========================================================= */
  function safeReadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : fallback;
    } catch {
      return fallback;
    }
  }

  function loadData() {
    const initialized = localStorage.getItem(STORAGE_KEYS.initialized);
    if (!initialized) {
      const seed = createSeedData();
      state.students = seed.students;
      state.logs = seed.logs;
      state.reminders = seed.reminders;
      saveAllData();
      localStorage.setItem(STORAGE_KEYS.initialized, 'true');
      return;
    }
    state.students = safeReadJson(STORAGE_KEYS.students, []).map(normalizeStudentRecord);
    state.logs = safeReadJson(STORAGE_KEYS.logs, []);
    state.reminders = safeReadJson(STORAGE_KEYS.reminders, []);
  }

  function saveAllData() {
    localStorage.setItem(STORAGE_KEYS.students, JSON.stringify(state.students));
    localStorage.setItem(STORAGE_KEYS.logs, JSON.stringify(state.logs));
    localStorage.setItem(STORAGE_KEYS.reminders, JSON.stringify(state.reminders));
    localStorage.setItem(STORAGE_KEYS.initialized, 'true');
  }

  function normalizeStudentRecord(raw) {
    const grade = GRADES.includes(String(raw.Grade || '').trim())
      ? String(raw.Grade).trim()
      : normalizeGrade(raw.Grade);
    return {
      Student_ID: String(raw.Student_ID || '').trim(),
      School: String(raw.School || SCHOOLS[0]).trim(),
      Class_Sec: String(raw.Class_Sec || '').trim(),
      Roll_No: String(raw.Roll_No || '').trim(),
      Student_Name: String(raw.Student_Name || '').trim(),
      Father_Name: String(raw.Father_Name || '').trim(),
      Admission_Type: ADMISSION_TYPES.includes(String(raw.Admission_Type || '').trim())
        ? String(raw.Admission_Type).trim()
        : 'Old',
      Grade: grade,
      Category_Status: computeCategoryStatus(grade),
      Parent_Phone: String(raw.Parent_Phone || '').trim(),
      Talent_Tags: normalizeTalentTags(raw.Talent_Tags)
    };
  }

  function normalizeGrade(val) {
    const g = String(val || '').trim().toUpperCase();
    if (GRADES.includes(g)) return g;
    if (g.startsWith('A+')) return 'A+';
    if (g.startsWith('A')) return 'A';
    if (g.startsWith('B+')) return 'B+';
    if (g.startsWith('B')) return 'B';
    if (g.startsWith('C') || g.startsWith('D') || g.startsWith('E')) return 'C';
    return 'B';
  }

  /* =========================================================
     CONFIRMATION MODAL HELPER
  ========================================================= */
  function openConfirmModal({ title, bodyHtml, buttons }) {
    const modal = document.getElementById('confirmModal');
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmBody').innerHTML = bodyHtml;

    const actions = document.getElementById('confirmActions');
    actions.innerHTML = '';

    buttons.forEach((btn) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.textContent = btn.label;
      el.className =
        btn.className ||
        'px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50';
      el.addEventListener('click', () => {
        closeConfirmModal();
        if (typeof btn.onClick === 'function') btn.onClick();
      });
      actions.appendChild(el);
    });

    modal.classList.remove('hidden');
  }

  function closeConfirmModal() {
    document.getElementById('confirmModal').classList.add('hidden');
  }

  /* =========================================================
     NAVIGATION & HEADER
  ========================================================= */
  const TAB_META = {
    dashboard: { title: 'Dashboard', subtitle: 'Overview & due items' },
    students: { title: 'Students', subtitle: 'Search & contact' },
    ai: { title: 'AI Entry', subtitle: 'Gemini note parser' },
    reminders: { title: 'Reminders', subtitle: 'Follow-up queue' },
    data: { title: 'Data Backup', subtitle: 'JSON & CSV sync' }
  };

  function switchTab(tabName) {
    if (!TAB_META[tabName]) return;
    state.tab = tabName;

    document.getElementById('headerTitle').textContent = TAB_META[tabName].title;
    document.getElementById('headerSubtitle').textContent = TAB_META[tabName].subtitle;

    document.querySelectorAll('main > section').forEach((sec) => {
      sec.classList.add('hidden');
    });
    const activeSec = document.getElementById(`view-${tabName}`);
    activeSec.classList.remove('hidden');
    // Re-trigger subtle entrance animation
    activeSec.classList.remove('view-panel');
    void activeSec.offsetWidth;
    activeSec.classList.add('view-panel');

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const isActive = btn.dataset.tab === tabName;
      btn.classList.toggle('text-brand-700', isActive);
      btn.classList.toggle('text-slate-500', !isActive);
      btn.setAttribute('aria-current', isActive ? 'page' : 'false');
      const pill = btn.querySelector('.nav-pill');
      pill.classList.toggle('bg-brand-100', isActive);
      pill.classList.toggle('text-brand-700', isActive);
    });

    renderActiveTab();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function updateReminderBadge() {
    const badge = document.getElementById('navReminderBadge');
    const urgentCount = getUrgentPendingReminders().length;
    if (urgentCount > 0) {
      badge.textContent = urgentCount > 99 ? '99+' : String(urgentCount);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  function renderActiveTab() {
    updateReminderBadge();
    if (state.tab === 'dashboard') renderDashboard();
    else if (state.tab === 'students') renderStudents();
    else if (state.tab === 'ai') renderAiEntryTab();
    else if (state.tab === 'reminders') renderReminders();
    else if (state.tab === 'data') renderDataTab();
  }

  /* =========================================================
     DASHBOARD TAB
  ========================================================= */
  function renderDashboard() {
    const container = document.getElementById('view-dashboard');
    const total = state.students.length;
    const performers = state.students.filter((s) => s.Category_Status === 'Performers').length;
    const lessPerformers = total - performers;
    const perfPct = total > 0 ? Math.round((performers / total) * 100) : 0;
    const lessPct = total > 0 ? 100 - perfPct : 0;

    const allPending = state.reminders.filter((r) => r.Status === 'Pending');
    const urgent = getUrgentPendingReminders();
    const overdueCount = urgent.filter((r) => (diffDaysFromToday(r.Reminder_Date) ?? 1) < 0).length;
    const dueTodayCount = urgent.filter((r) => diffDaysFromToday(r.Reminder_Date) === 0).length;

    const schoolCounts = {};
    SCHOOLS.forEach((sc) => {
      schoolCounts[sc] = state.students.filter((s) => s.School === sc).length;
    });

    const recentLogs = [...state.logs]
      .sort((a, b) => (b.Date || '').localeCompare(a.Date || '') || (b.Log_ID || '').localeCompare(a.Log_ID || ''))
      .slice(0, 5);

    const urgentCardHtml =
      urgent.length > 0
        ? `
        <div class="rounded-2xl bg-gradient-to-br from-amber-50 via-white to-rose-50 border border-amber-200 shadow-card overflow-hidden mb-4">
          <div class="px-4 py-3 border-b border-amber-200/70 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                ${ICONS.bell}
              </span>
              <div class="min-w-0">
                <h2 class="text-sm font-bold text-slate-900 leading-tight">
                  ${urgent.length} Reminder${urgent.length === 1 ? '' : 's'} Due Today / Overdue
                </h2>
                <p class="text-[11px] text-amber-800 font-medium">
                  ${overdueCount > 0 ? `${overdueCount} overdue` : ''}${overdueCount > 0 && dueTodayCount > 0 ? ' · ' : ''}${dueTodayCount > 0 ? `${dueTodayCount} due today` : ''}
                </p>
              </div>
            </div>
            <button type="button" data-dash-action="goto-reminders" class="text-xs font-semibold text-brand-700 hover:text-brand-800 whitespace-nowrap flex items-center gap-0.5 px-2 py-1 rounded-lg hover:bg-white/70">
              View All ${ICONS.chevronRight}
            </button>
          </div>
          <div class="divide-y divide-amber-100/90">
            ${urgent
              .slice(0, 3)
              .map((rem) => {
                const st = getStudentById(rem.Student_ID);
                const meta = getDueBadgeMeta(rem);
                return `
                <div class="px-4 py-3 flex items-start gap-3">
                  <button type="button" data-open-student="${escapeHtml(rem.Student_ID)}" data-open-tab="reminders" class="flex-1 text-left min-w-0">
                    <div class="flex flex-wrap items-center gap-1.5 mb-0.5">
                      <span class="text-sm font-semibold text-slate-900 truncate">${escapeHtml(st ? st.Student_Name : rem.Student_ID)}</span>
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.classes}">${escapeHtml(meta.label)}</span>
                    </div>
                    <p class="text-xs text-slate-600 line-clamp-2">${escapeHtml(rem.Action_Needed || rem.Feedback_Expectation)}</p>
                    ${
                      st
                        ? `<p class="text-[11px] text-slate-400 mt-1">${escapeHtml(st.School)} · ${escapeHtml(st.Class_Sec)} · Roll ${escapeHtml(st.Roll_No)}</p>`
                        : ''
                    }
                  </button>
                  <button type="button" data-toggle-reminder="${escapeHtml(rem.Note_ID)}" class="tap-scale shrink-0 inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold shadow-sm" aria-label="Mark reminder done">
                    ${ICONS.check}
                    <span>Done</span>
                  </button>
                </div>`;
              })
              .join('')}
          </div>
        </div>`
        : `
        <div class="rounded-2xl bg-emerald-50/80 border border-emerald-200 px-4 py-3 mb-4 flex items-center justify-between gap-3">
          <div class="flex items-center gap-2.5">
            <span class="w-8 h-8 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              ${ICONS.check}
            </span>
            <div>
              <h2 class="text-sm font-bold text-emerald-900">All Caught Up</h2>
              <p class="text-xs text-emerald-700">No reminders overdue or due today${allPending.length > 0 ? ` (${allPending.length} upcoming)` : ''}.</p>
            </div>
          </div>
          <button type="button" data-dash-action="goto-reminders" class="text-xs font-semibold text-emerald-800 whitespace-nowrap underline underline-offset-2">
            Reminders
          </button>
        </div>`;

    container.innerHTML = `
      ${urgentCardHtml}

      <!-- Summary KPI Cards -->
      <div class="grid grid-cols-3 gap-2.5 mb-3">
        <button type="button" data-dash-filter-category="" class="tap-scale text-left rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-card">
          <span class="text-[11px] font-semibold text-slate-500 block">Total Students</span>
          <span class="mt-1.5 block text-2xl font-bold text-slate-900 tabular-nums leading-none">${total}</span>
          <span class="mt-2 block text-[11px] text-slate-400">${Object.values(schoolCounts).filter((c) => c > 0).length} active school${Object.values(schoolCounts).filter((c) => c > 0).length === 1 ? '' : 's'}</span>
        </button>

        <button type="button" data-dash-filter-category="Performers" class="tap-scale text-left rounded-2xl bg-emerald-50/70 border border-emerald-200 p-3.5 shadow-card">
          <span class="text-[11px] font-semibold text-emerald-700 block">Performers</span>
          <span class="mt-1.5 block text-2xl font-bold text-emerald-800 tabular-nums leading-none">${performers}</span>
          <span class="mt-2 block text-[11px] font-medium text-emerald-600 tabular-nums">${perfPct}% (A+–B)</span>
        </button>

        <button type="button" data-dash-filter-category="Less performers" class="tap-scale text-left rounded-2xl bg-rose-50/70 border border-rose-200 p-3.5 shadow-card">
          <span class="text-[11px] font-semibold text-rose-700 block">Less perf.</span>
          <span class="mt-1.5 block text-2xl font-bold text-rose-800 tabular-nums leading-none">${lessPerformers}</span>
          <span class="mt-2 block text-[11px] font-medium text-rose-600 tabular-nums">${lessPct}% (Grade C)</span>
        </button>
      </div>

      <!-- Performance Distribution Bar -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card mb-4">
        <div class="flex items-center justify-between text-xs font-semibold mb-2">
          <span class="text-slate-700">Performers vs Less performers</span>
          <span class="text-slate-500 tabular-nums">${performers} / ${lessPerformers}</span>
        </div>
        <div class="w-full h-3 rounded-full bg-slate-100 overflow-hidden flex">
          ${
            total > 0
              ? `
            <div class="h-full bg-emerald-500 transition-all duration-300" style="width:${perfPct}%"></div>
            <div class="h-full bg-rose-500 transition-all duration-300" style="width:${lessPct}%"></div>
          `
              : ''
          }
        </div>
        <div class="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-3 text-xs">
          <div class="flex items-center justify-between bg-slate-50 rounded-xl px-3 py-2">
            <span class="text-slate-500 font-medium">Participation Logs</span>
            <span class="font-bold text-slate-800 tabular-nums">${state.logs.length}</span>
          </div>
          <div class="flex items-center justify-between bg-slate-50 rounded-xl px-3 py-2">
            <span class="text-slate-500 font-medium">Pending Follow-ups</span>
            <span class="font-bold ${allPending.length > 0 ? 'text-amber-700' : 'text-slate-800'} tabular-nums">${allPending.length}</span>
          </div>
        </div>
      </div>

      <!-- Quick Filter by School -->
      <div class="mb-4">
        <div class="flex items-center justify-between mb-2 px-0.5">
          <h2 class="text-xs font-bold uppercase tracking-wider text-slate-500">Schools</h2>
          <button type="button" data-dash-action="goto-students" class="text-xs font-semibold text-brand-700">See all students</button>
        </div>
        <div class="grid grid-cols-2 gap-2">
          ${SCHOOLS.map(
            (sc) => `
            <button type="button" data-dash-filter-school="${escapeHtml(sc)}" class="tap-scale flex items-center justify-between rounded-xl bg-white border border-slate-200/80 px-3.5 py-2.5 shadow-card text-left hover:border-brand-200">
              <span class="text-xs font-semibold text-slate-800 truncate pr-2">${escapeHtml(sc)}</span>
              <span class="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 tabular-nums">${schoolCounts[sc]}</span>
            </button>
          `
          ).join('')}
        </div>
      </div>

      <!-- Recent Participation Activity -->
      <div class="rounded-2xl bg-white border border-slate-200/80 shadow-card overflow-hidden">
        <div class="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <h2 class="text-sm font-bold text-slate-900">Recent Participation</h2>
          <span class="text-[11px] font-medium text-slate-400">Latest ${recentLogs.length}</span>
        </div>
        ${
          recentLogs.length === 0
            ? `<p class="px-4 py-6 text-center text-xs text-slate-500">No participation logs yet. Open a student profile to add one.</p>`
            : `<div class="divide-y divide-slate-100">
              ${recentLogs
                .map((log) => {
                  const st = getStudentById(log.Student_ID);
                  return `
                  <button type="button" data-open-student="${escapeHtml(log.Student_ID)}" data-open-tab="logs" class="w-full text-left px-4 py-3 hover:bg-slate-50/80 transition-colors flex items-start justify-between gap-3">
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="text-sm font-semibold text-slate-900 truncate">${escapeHtml(st ? st.Student_Name : log.Student_ID)}</span>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-50 text-brand-700 border border-brand-100">${escapeHtml(log.Event_or_Activity)}</span>
                        <span class="text-[10px] font-medium text-slate-400">${escapeHtml(log.Pillar_Role)}</span>
                      </div>
                      <p class="text-xs text-slate-600 mt-1 line-clamp-2">${escapeHtml(log.Remarks || 'No remarks added.')}</p>
                    </div>
                    <span class="text-[11px] text-slate-400 whitespace-nowrap tabular-nums shrink-0 mt-0.5">${escapeHtml(formatDisplayDate(log.Date))}</span>
                  </button>`;
                })
                .join('')}
            </div>`
        }
      </div>
    `;

    // Wire Dashboard events
    container.querySelectorAll('[data-dash-action="goto-reminders"]').forEach((el) =>
      el.addEventListener('click', () => {
        state.reminderFilter = 'Pending';
        switchTab('reminders');
      })
    );
    container.querySelectorAll('[data-dash-action="goto-students"]').forEach((el) =>
      el.addEventListener('click', () => switchTab('students'))
    );
    container.querySelectorAll('[data-dash-filter-category]').forEach((el) =>
      el.addEventListener('click', () => {
        state.filters.school = '';
        state.filters.classSec = '';
        state.filters.tag = '';
        state.filters.category = el.dataset.dashFilterCategory || '';
        switchTab('students');
      })
    );
    container.querySelectorAll('[data-dash-filter-school]').forEach((el) =>
      el.addEventListener('click', () => {
        state.filters.category = '';
        state.filters.classSec = '';
        state.filters.tag = '';
        state.filters.school = el.dataset.dashFilterSchool || '';
        switchTab('students');
      })
    );
    container.querySelectorAll('[data-open-student]').forEach((el) =>
      el.addEventListener('click', () => {
        openStudentDetail(el.dataset.openStudent, el.dataset.openTab || 'logs');
      })
    );
    container.querySelectorAll('[data-toggle-reminder]').forEach((el) =>
      el.addEventListener('click', () => toggleReminderStatus(el.dataset.toggleReminder))
    );
  }

  /* =========================================================
     STUDENTS TAB (INSTANT SEARCH + FILTER CHIPS)
  ========================================================= */
  function getFilteredStudents() {
    const q = state.filters.search.trim().toLowerCase();
    const list = state.students.filter((s) => {
      if (state.filters.school && s.School !== state.filters.school) return false;
      if (state.filters.classSec && s.Class_Sec !== state.filters.classSec) return false;
      if (state.filters.category && s.Category_Status !== state.filters.category) return false;
      if (state.filters.tag && !s.Talent_Tags.includes(state.filters.tag)) return false;

      if (q) {
        const directFields = [
          s.Student_ID,
          s.School,
          s.Class_Sec,
          s.Roll_No,
          s.Student_Name,
          s.Father_Name,
          s.Admission_Type,
          s.Grade,
          s.Category_Status,
          s.Parent_Phone,
          ...(s.Talent_Tags || [])
        ];
        const linkedRemarks = state.logs
          .filter((l) => l.Student_ID === s.Student_ID)
          .flatMap((l) => [l.Remarks, l.Event_or_Activity, l.Pillar_Role]);
        const linkedNotes = state.reminders
          .filter((r) => r.Student_ID === s.Student_ID)
          .flatMap((r) => [r.Feedback_Expectation, r.Action_Needed]);

        const haystack = [...directFields, ...linkedRemarks, ...linkedNotes]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();

        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    const sortKey = state.filters.sort;
    list.sort((a, b) => {
      if (sortKey === 'class') {
        const c = a.Class_Sec.localeCompare(b.Class_Sec, undefined, { numeric: true });
        if (c !== 0) return c;
        return (parseInt(a.Roll_No, 10) || 0) - (parseInt(b.Roll_No, 10) || 0);
      }
      if (sortKey === 'roll') {
        return (parseInt(a.Roll_No, 10) || 0) - (parseInt(b.Roll_No, 10) || 0);
      }
      if (sortKey === 'grade') {
        return GRADES.indexOf(a.Grade) - GRADES.indexOf(b.Grade);
      }
      return a.Student_Name.localeCompare(b.Student_Name);
    });

    return list;
  }

  function hasActiveFilters() {
    return Boolean(
      state.filters.search.trim() ||
        state.filters.school ||
        state.filters.classSec ||
        state.filters.category ||
        state.filters.tag
    );
  }

  function renderStudents() {
    const container = document.getElementById('view-students');
    const uniqueClasses = [...new Set(state.students.map((s) => s.Class_Sec).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b, undefined, { numeric: true })
    );

    const searchInputExists = container.querySelector('#studentSearchInput');
    if (!searchInputExists) {
      container.innerHTML = `
        <!-- Sticky Search Bar -->
        <div class="sticky top-[60px] z-20 -mx-4 px-4 pt-1 pb-2.5 bg-[#F4F7FB]/95 backdrop-blur-sm">
          <div class="relative flex items-center">
            <span class="absolute left-3.5 text-slate-400 pointer-events-none">${ICONS.search}</span>
            <input
              id="studentSearchInput"
              type="search"
              autocomplete="off"
              placeholder="Search name, father, class, phone, or remark..."
              value="${escapeHtml(state.filters.search)}"
              class="w-full pl-10 pr-10 py-3 rounded-2xl bg-white border border-slate-200 shadow-card text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"
            />
            <button
              id="clearSearchBtn"
              type="button"
              class="${state.filters.search ? '' : 'hidden'} absolute right-2.5 w-7 h-7 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center"
              aria-label="Clear search"
            >
              ${ICONS.close}
            </button>
          </div>
        </div>

        <!-- Quick Filter Chips Area -->
        <div id="studentFilterChipsWrap" class="space-y-2 mb-3"></div>

        <!-- Results Header -->
        <div class="flex items-center justify-between gap-2 mb-2.5 px-0.5">
          <span id="studentResultCount" class="text-xs font-semibold text-slate-500 tabular-nums"></span>
          <div class="flex items-center gap-2">
            <button id="clearAllFiltersBtn" type="button" class="hidden text-xs font-semibold text-brand-700 hover:underline">Clear filters</button>
            <select id="studentSortSelect" aria-label="Sort students" class="text-xs font-semibold text-slate-600 bg-white border border-slate-200 rounded-lg px-2 py-1 focus:outline-none focus:border-brand-500">
              <option value="name">Sort: Name</option>
              <option value="class">Sort: Class</option>
              <option value="roll">Sort: Roll No</option>
              <option value="grade">Sort: Grade</option>
            </select>
          </div>
        </div>

        <!-- Student Cards List -->
        <div id="studentListContainer" class="space-y-2.5"></div>
      `;

      const searchEl = container.querySelector('#studentSearchInput');
      const clearBtn = container.querySelector('#clearSearchBtn');
      const sortEl = container.querySelector('#studentSortSelect');
      sortEl.value = state.filters.sort;

      searchEl.addEventListener('input', (e) => {
        state.filters.search = e.target.value;
        clearBtn.classList.toggle('hidden', !state.filters.search);
        renderStudentListOnly();
      });

      clearBtn.addEventListener('click', () => {
        state.filters.search = '';
        searchEl.value = '';
        clearBtn.classList.add('hidden');
        searchEl.focus();
        renderStudentListOnly();
      });

      sortEl.addEventListener('change', (e) => {
        state.filters.sort = e.target.value;
        renderStudentListOnly();
      });

      container.querySelector('#clearAllFiltersBtn').addEventListener('click', () => {
        state.filters.search = '';
        state.filters.school = '';
        state.filters.classSec = '';
        state.filters.category = '';
        state.filters.tag = '';
        searchEl.value = '';
        clearBtn.classList.add('hidden');
        renderStudentFilterChips(uniqueClasses);
        renderStudentListOnly();
      });
    } else {
      const searchEl = container.querySelector('#studentSearchInput');
      if (searchEl.value !== state.filters.search) searchEl.value = state.filters.search;
      container.querySelector('#clearSearchBtn').classList.toggle('hidden', !state.filters.search);
      container.querySelector('#studentSortSelect').value = state.filters.sort;
    }

    renderStudentFilterChips(uniqueClasses);
    renderStudentListOnly();
  }

  function chipClass(active, tone = 'brand') {
    if (active) {
      if (tone === 'green') return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-emerald-600 text-white border border-emerald-600 shadow-sm';
      if (tone === 'red') return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-rose-600 text-white border border-rose-600 shadow-sm';
      return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-brand-600 text-white border border-brand-600 shadow-sm';
    }
    if (tone === 'green') return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-emerald-700 border border-emerald-200 hover:bg-emerald-50';
    if (tone === 'red') return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-rose-700 border border-rose-200 hover:bg-rose-50';
    return 'chip-btn shrink-0 px-3 py-1.5 rounded-full text-xs font-medium bg-white text-slate-700 border border-slate-200 hover:bg-slate-50';
  }

  function renderStudentFilterChips(uniqueClasses) {
    const wrap = document.getElementById('studentFilterChipsWrap');
    if (!wrap) return;

    const classesList =
      uniqueClasses ||
      [...new Set(state.students.map((s) => s.Class_Sec).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true })
      );

    wrap.innerHTML = `
      <!-- Row 1: Category & School -->
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button type="button" data-filter-cat="Performers" class="${chipClass(state.filters.category === 'Performers', 'green')}">Performers</button>
        <button type="button" data-filter-cat="Less performers" class="${chipClass(state.filters.category === 'Less performers', 'red')}">Less performers</button>
        <span class="w-px h-5 bg-slate-200 shrink-0 mx-0.5"></span>
        ${SCHOOLS.map(
          (sc) =>
            `<button type="button" data-filter-school="${escapeHtml(sc)}" class="${chipClass(state.filters.school === sc)}">${escapeHtml(sc)}</button>`
        ).join('')}
      </div>

      <!-- Row 2: Class/Sec & Talent Tags -->
      <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        ${classesList
          .map(
            (cls) =>
              `<button type="button" data-filter-class="${escapeHtml(cls)}" class="${chipClass(state.filters.classSec === cls)}">Class ${escapeHtml(cls)}</button>`
          )
          .join('')}
        ${classesList.length > 0 ? '<span class="w-px h-5 bg-slate-200 shrink-0 mx-0.5"></span>' : ''}
        ${TALENT_TAGS.map(
          (tag) =>
            `<button type="button" data-filter-tag="${escapeHtml(tag)}" class="${chipClass(state.filters.tag === tag)}">${escapeHtml(tag)}</button>`
        ).join('')}
      </div>
    `;

    wrap.querySelectorAll('[data-filter-cat]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const val = btn.dataset.filterCat;
        state.filters.category = state.filters.category === val ? '' : val;
        renderStudentFilterChips(classesList);
        renderStudentListOnly();
      })
    );
    wrap.querySelectorAll('[data-filter-school]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const val = btn.dataset.filterSchool;
        state.filters.school = state.filters.school === val ? '' : val;
        renderStudentFilterChips(classesList);
        renderStudentListOnly();
      })
    );
    wrap.querySelectorAll('[data-filter-class]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const val = btn.dataset.filterClass;
        state.filters.classSec = state.filters.classSec === val ? '' : val;
        renderStudentFilterChips(classesList);
        renderStudentListOnly();
      })
    );
    wrap.querySelectorAll('[data-filter-tag]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const val = btn.dataset.filterTag;
        state.filters.tag = state.filters.tag === val ? '' : val;
        renderStudentFilterChips(classesList);
        renderStudentListOnly();
      })
    );
  }

  function renderStudentListOnly() {
    const listEl = document.getElementById('studentListContainer');
    const countEl = document.getElementById('studentResultCount');
    const clearAllBtn = document.getElementById('clearAllFiltersBtn');
    if (!listEl) return;

    const filtered = getFilteredStudents();
    countEl.textContent = `Showing ${filtered.length} of ${state.students.length} student${state.students.length === 1 ? '' : 's'}`;
    clearAllBtn.classList.toggle('hidden', !hasActiveFilters());

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="rounded-2xl bg-white border border-slate-200/80 p-8 text-center shadow-card">
          <p class="text-sm font-bold text-slate-800">${state.students.length === 0 ? 'No students added yet' : 'No matching students'}</p>
          <p class="text-xs text-slate-500 mt-1">${state.students.length === 0 ? 'Tap "+ Add" above or import your Google Sheets CSV in the Data tab.' : 'Try adjusting your search term or clearing filter chips.'}</p>
          ${
            state.students.length === 0
              ? `<button type="button" id="emptyAddStudentBtn" class="mt-4 px-4 py-2 rounded-xl bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700">+ Add First Student</button>`
              : ''
          }
        </div>
      `;
      const emptyBtn = listEl.querySelector('#emptyAddStudentBtn');
      if (emptyBtn) emptyBtn.addEventListener('click', () => openStudentForm('add'));
      return;
    }

    listEl.innerHTML = filtered
      .map((s) => {
        const isPerformer = s.Category_Status === 'Performers';
        const avatarClasses = isPerformer
          ? 'bg-emerald-100 text-emerald-800 ring-emerald-200'
          : 'bg-rose-100 text-rose-800 ring-rose-200';
        const pendingRems = state.reminders.filter((r) => r.Student_ID === s.Student_ID && r.Status === 'Pending');
        const hasUrgent = pendingRems.some((r) => (diffDaysFromToday(r.Reminder_Date) ?? 1) <= 0);
        const logCount = state.logs.filter((l) => l.Student_ID === s.Student_ID).length;

        return `
        <article
          data-student-card="${escapeHtml(s.Student_ID)}"
          class="tap-scale cursor-pointer rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-card hover:border-brand-200 transition-colors"
        >
          <div class="flex items-start gap-3">
            <div class="w-11 h-11 rounded-2xl ring-1 ${avatarClasses} flex items-center justify-center font-bold text-sm shrink-0">
              ${escapeHtml(getInitials(s.Student_Name))}
            </div>

            <div class="flex-1 min-w-0">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <h3 class="text-[15px] font-bold text-slate-900 truncate">${escapeHtml(s.Student_Name)}</h3>
                    ${
                      pendingRems.length > 0
                        ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold ${hasUrgent ? 'bg-amber-100 text-amber-800' : 'bg-sky-50 text-sky-700'}" title="${pendingRems.length} pending reminder(s)">${ICONS.calendar} ${pendingRems.length}</span>`
                        : ''
                    }
                  </div>
                  <p class="text-[11px] text-slate-500 mt-0.5 truncate">
                    <span class="font-semibold text-slate-600">${escapeHtml(s.School)}</span> · ${escapeHtml(s.Class_Sec)} · Roll ${escapeHtml(s.Roll_No)} · ${escapeHtml(s.Admission_Type)}
                  </p>
                </div>

                <span class="shrink-0 px-2 py-0.5 rounded-lg text-xs font-extrabold tabular-nums ${isPerformer ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}">
                  ${escapeHtml(s.Grade)}
                </span>
              </div>

              <div class="mt-2 flex flex-wrap items-center gap-1.5">
                ${categoryBadgeHtml(s.Category_Status)}
                <span class="text-[11px] text-slate-400">Father: <span class="text-slate-600 font-medium">${escapeHtml(s.Father_Name)}</span></span>
              </div>

              ${
                s.Talent_Tags && s.Talent_Tags.length > 0
                  ? `<div class="mt-2 flex flex-wrap gap-1">
                      ${s.Talent_Tags.map(
                        (tag) => `<span class="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-600">${escapeHtml(tag)}</span>`
                      ).join('')}
                    </div>`
                  : ''
              }

              <div class="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                <span class="text-[11px] text-slate-400 tabular-nums truncate">${escapeHtml(s.Student_ID)} · ${logCount} log${logCount === 1 ? '' : 's'}</span>

                <div class="flex items-center gap-1.5 shrink-0" data-stop-prop="true">
                  <a
                    href="${escapeHtml(getTelHref(s.Parent_Phone))}"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-50 hover:bg-brand-100 text-brand-700 text-xs font-semibold min-h-[34px]"
                    aria-label="Call parent of ${escapeHtml(s.Student_Name)}"
                  >
                    ${ICONS.phone}
                    <span>Call</span>
                  </a>
                  <a
                    href="${escapeHtml(getWhatsAppHref(s.Parent_Phone, s.Student_Name))}"
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold min-h-[34px]"
                    aria-label="WhatsApp parent of ${escapeHtml(s.Student_Name)}"
                  >
                    ${ICONS.whatsapp}
                    <span>WhatsApp</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </article>`;
      })
      .join('');

    listEl.querySelectorAll('[data-stop-prop="true"]').forEach((el) =>
      el.addEventListener('click', (e) => e.stopPropagation())
    );
    listEl.querySelectorAll('[data-student-card]').forEach((card) =>
      card.addEventListener('click', () => openStudentDetail(card.dataset.studentCard, 'logs'))
    );
  }

  /* =========================================================
     STUDENT DETAIL DRAWER / MODAL
  ========================================================= */
  function openStudentDetail(studentId, initialTab = 'logs') {
    const student = getStudentById(studentId);
    if (!student) {
      showToast('Student record not found', 'error');
      return;
    }
    state.detailStudentId = studentId;
    state.detailTab = initialTab;
    state.showAddLogForm = false;
    state.showAddReminderForm = false;
    renderStudentDetail();
    document.getElementById('studentDetailModal').classList.remove('hidden');
  }

  function closeStudentDetail() {
    document.getElementById('studentDetailModal').classList.add('hidden');
    state.detailStudentId = null;
  }

  function renderStudentDetail() {
    const s = getStudentById(state.detailStudentId);
    if (!s) {
      closeStudentDetail();
      return;
    }
    const content = document.getElementById('studentDetailContent');
    const isPerformer = s.Category_Status === 'Performers';
    const logs = getLogsForStudent(s.Student_ID);
    const reminders = getRemindersForStudent(s.Student_ID);
    const pendingCount = reminders.filter((r) => r.Status === 'Pending').length;

    content.innerHTML = `
      <!-- Profile Header -->
      <div class="bg-white px-5 pt-4 pb-4 border-b border-slate-200/80 sticky top-0 z-10">
        <div class="flex items-start justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-12 h-12 rounded-2xl flex items-center justify-center font-bold text-base shrink-0 ring-1 ${isPerformer ? 'bg-emerald-100 text-emerald-800 ring-emerald-200' : 'bg-rose-100 text-rose-800 ring-rose-200'}">
              ${escapeHtml(getInitials(s.Student_Name))}
            </div>
            <div class="min-w-0">
              <h2 id="detailStudentName" class="text-lg font-bold text-slate-900 leading-tight truncate">${escapeHtml(s.Student_Name)}</h2>
              <p class="text-xs text-slate-500 mt-0.5 tabular-nums">${escapeHtml(s.Student_ID)} · ${escapeHtml(s.School)}</p>
            </div>
          </div>
          <button id="closeDetailBtn" type="button" class="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600 shrink-0" aria-label="Close profile">
            ${ICONS.close}
          </button>
        </div>

        <!-- Status & Edit Row -->
        <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-1.5 flex-wrap">
            ${categoryBadgeHtml(s.Category_Status)}
            <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold ${isPerformer ? 'bg-emerald-100/70 text-emerald-800' : 'bg-rose-100/70 text-rose-800'}">Grade ${escapeHtml(s.Grade)}</span>
          </div>
          <div class="flex items-center gap-1.5">
            <button id="editDetailStudentBtn" type="button" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200">
              ${ICONS.edit} Edit
            </button>
            <button id="deleteDetailStudentBtn" type="button" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100" aria-label="Delete student">
              ${ICONS.trash}
            </button>
          </div>
        </div>

        <!-- Quick Call & WhatsApp Bar -->
        <div class="mt-3 grid grid-cols-5 gap-2">
          <a href="${escapeHtml(getTelHref(s.Parent_Phone))}" class="tap-scale col-span-2 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-sm">
            ${ICONS.phone} Call Parent
          </a>
          <a href="${escapeHtml(getWhatsAppHref(s.Parent_Phone, s.Student_Name))}" target="_blank" rel="noopener noreferrer" class="tap-scale col-span-2 inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-sm">
            ${ICONS.whatsapp} WhatsApp
          </a>
          <button id="copyPhoneBtn" type="button" class="tap-scale col-span-1 inline-flex items-center justify-center gap-1 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold" title="Copy phone number" aria-label="Copy phone number">
            ${ICONS.copy}
          </button>
        </div>
      </div>

      <!-- Profile Meta Details -->
      <div class="px-5 py-3.5 bg-white mt-2 border-y border-slate-200/70">
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <span class="text-slate-400 block">Class / Sec</span>
            <span class="font-semibold text-slate-800">${escapeHtml(s.Class_Sec)}</span>
          </div>
          <div>
            <span class="text-slate-400 block">Roll No</span>
            <span class="font-semibold text-slate-800 tabular-nums">${escapeHtml(s.Roll_No)}</span>
          </div>
          <div>
            <span class="text-slate-400 block">Admission</span>
            <span class="font-semibold text-slate-800">${escapeHtml(s.Admission_Type)}</span>
          </div>
          <div>
            <span class="text-slate-400 block">Parent Phone</span>
            <span class="font-semibold text-slate-800 tabular-nums">${escapeHtml(s.Parent_Phone)}</span>
          </div>
        </div>
        <div class="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div>
            <span class="text-slate-400">Father Name: </span>
            <span class="font-semibold text-slate-800">${escapeHtml(s.Father_Name)}</span>
          </div>
        </div>
        <div class="mt-3 pt-3 border-t border-slate-100">
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-[11px] font-semibold text-slate-500">Talent Tags <span class="font-normal text-slate-400">(tap to toggle)</span></span>
            <span class="text-[10px] font-semibold text-brand-700 tabular-nums">${(s.Talent_Tags || []).length} selected</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${TALENT_TAGS.map((tag) => {
              const active = (s.Talent_Tags || []).includes(tag);
              return `<button type="button" data-detail-toggle-tag="${escapeHtml(tag)}" class="chip-btn px-2.5 py-1 rounded-full text-[11px] font-semibold border ${active ? 'bg-brand-600 text-white border-brand-600 shadow-sm' : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'}">${escapeHtml(tag)}</button>`;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- Segmented Tabs for Related Tables -->
      <div class="px-5 pt-4 pb-6">
        <div class="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-200/70 mb-3.5">
          <button type="button" data-detail-tab="logs" class="py-2 rounded-lg text-xs font-bold transition-all ${state.detailTab === 'logs' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}">
            Participation (${logs.length})
          </button>
          <button type="button" data-detail-tab="reminders" class="py-2 rounded-lg text-xs font-bold transition-all ${state.detailTab === 'reminders' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}">
            Feedback &amp; Reminders (${pendingCount})
          </button>
        </div>

        ${state.detailTab === 'logs' ? renderDetailLogsSection(logs) : renderDetailRemindersSection(reminders)}
      </div>
    `;

    // Wire events inside drawer
    content.querySelector('#closeDetailBtn').addEventListener('click', closeStudentDetail);
    content.querySelector('#editDetailStudentBtn').addEventListener('click', () => {
      openStudentForm('edit', s.Student_ID);
    });
    content.querySelector('#deleteDetailStudentBtn').addEventListener('click', () => {
      confirmDeleteStudent(s);
    });
    content.querySelectorAll('[data-detail-toggle-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.detailToggleTag;
        const current = Array.isArray(s.Talent_Tags) ? s.Talent_Tags : [];
        s.Talent_Tags = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
        saveAllData();
        renderStudentDetail();
        renderActiveTab();
        pushSheetUpsert('Students_Master', s);
      });
    });
    content.querySelector('#copyPhoneBtn').addEventListener('click', () => {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard
          .writeText(s.Parent_Phone)
          .then(() => showToast(`Copied ${s.Parent_Phone}`))
          .catch(() => showToast(`Phone: ${s.Parent_Phone}`, 'info'));
      } else {
        showToast(`Phone: ${s.Parent_Phone}`, 'info');
      }
    });

    content.querySelectorAll('[data-detail-tab]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.detailTab = btn.dataset.detailTab;
        renderStudentDetail();
      })
    );

    // Participation form toggle & submit
    const toggleLogBtn = content.querySelector('#toggleAddLogFormBtn');
    if (toggleLogBtn) {
      toggleLogBtn.addEventListener('click', () => {
        state.showAddLogForm = !state.showAddLogForm;
        renderStudentDetail();
      });
    }
    const logForm = content.querySelector('#addLogForm');
    if (logForm) {
      logForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const newLog = {
          Log_ID: generateSeqId('LOG', state.logs, 'Log_ID'),
          Student_ID: s.Student_ID,
          Date: logForm.logDate.value || todayISO(),
          Event_or_Activity: logForm.logEvent.value,
          Pillar_Role: logForm.logPillar.value,
          Remarks: logForm.logRemarks.value.trim()
        };
        state.logs.push(newLog);
        saveAllData();
        state.showAddLogForm = false;
        showToast('Participation log added');
        renderStudentDetail();
        renderActiveTab();
        pushSheetUpsert('Participation_Log', newLog);
      });
    }
    content.querySelectorAll('[data-delete-log]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const logId = btn.dataset.deleteLog;
        state.logs = state.logs.filter((l) => l.Log_ID !== logId);
        saveAllData();
        showToast('Log deleted', 'info');
        renderStudentDetail();
        renderActiveTab();
      })
    );

    // Reminder form toggle & submit
    const toggleRemBtn = content.querySelector('#toggleAddRemFormBtn');
    if (toggleRemBtn) {
      toggleRemBtn.addEventListener('click', () => {
        state.showAddReminderForm = !state.showAddReminderForm;
        renderStudentDetail();
      });
    }
    const remForm = content.querySelector('#addReminderForm');
    if (remForm) {
      remForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const newRem = {
          Note_ID: generateSeqId('NOTE', state.reminders, 'Note_ID'),
          Student_ID: s.Student_ID,
          Date_Logged: remForm.remLogged.value || todayISO(),
          Feedback_Expectation: remForm.remFeedback.value.trim(),
          Action_Needed: remForm.remAction.value.trim(),
          Reminder_Date: remForm.remDate.value || todayISO(),
          Status: 'Pending'
        };
        state.reminders.push(newRem);
        saveAllData();
        state.showAddReminderForm = false;
        showToast('Parent reminder saved');
        renderStudentDetail();
        renderActiveTab();
        pushSheetUpsert('Parent_Feedback_Reminders', newRem);
      });
    }
    content.querySelectorAll('[data-detail-toggle-rem]').forEach((btn) =>
      btn.addEventListener('click', () => {
        toggleReminderStatus(btn.dataset.detailToggleRem);
        renderStudentDetail();
      })
    );
    content.querySelectorAll('[data-delete-rem]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const noteId = btn.dataset.deleteRem;
        state.reminders = state.reminders.filter((r) => r.Note_ID !== noteId);
        saveAllData();
        showToast('Reminder deleted', 'info');
        renderStudentDetail();
        renderActiveTab();
      })
    );
  }

  function renderDetailLogsSection(logs) {
    return `
      <div class="space-y-3">
        <button id="toggleAddLogFormBtn" type="button" class="tap-scale w-full py-2.5 px-4 rounded-xl ${state.showAddLogForm ? 'bg-slate-200 text-slate-700' : 'bg-brand-600 text-white hover:bg-brand-700'} text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm">
          ${state.showAddLogForm ? `${ICONS.close} Cancel Log Form` : `${ICONS.plus} Add Participation Log`}
        </button>

        ${
          state.showAddLogForm
            ? `
          <form id="addLogForm" class="rounded-2xl bg-white border border-brand-200 p-4 shadow-card space-y-3">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Date</label>
                <input name="logDate" type="date" value="${todayISO()}" required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600" />
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Event / Activity</label>
                <select name="logEvent" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600">
                  ${EVENTS.map((ev) => `<option value="${escapeHtml(ev)}">${escapeHtml(ev)}</option>`).join('')}
                </select>
              </div>
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Pillar / Role</label>
              <select name="logPillar" class="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600">
                ${PILLAR_ROLES.map((pr) => `<option value="${escapeHtml(pr)}">${escapeHtml(pr)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Remarks</label>
              <textarea name="logRemarks" rows="2" required placeholder="How did the student perform? Key observations..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"></textarea>
            </div>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold">Save Participation Log</button>
          </form>
        `
            : ''
        }

        ${
          logs.length === 0
            ? `<div class="rounded-2xl bg-white border border-slate-200/80 p-6 text-center text-xs text-slate-500">No participation logs recorded yet.</div>`
            : logs
                .map(
                  (log) => `
              <div class="rounded-2xl bg-white border border-slate-200/80 p-3.5 shadow-card">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex flex-wrap items-center gap-1.5">
                    <span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-brand-50 text-brand-700 border border-brand-100">${escapeHtml(log.Event_or_Activity)}</span>
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">${escapeHtml(log.Pillar_Role)}</span>
                  </div>
                  <button type="button" data-delete-log="${escapeHtml(log.Log_ID)}" class="text-slate-300 hover:text-rose-600 p-1 -mr-1" aria-label="Delete log">
                    ${ICONS.trash}
                  </button>
                </div>
                <p class="text-xs text-slate-700 mt-2 leading-relaxed">${escapeHtml(log.Remarks)}</p>
                <div class="mt-2 flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
                  <span>${escapeHtml(log.Log_ID)}</span>
                  <span>${escapeHtml(formatDisplayDate(log.Date))}</span>
                </div>
              </div>`
                )
                .join('')
        }
      </div>
    `;
  }

  function renderDetailRemindersSection(reminders) {
    return `
      <div class="space-y-3">
        <button id="toggleAddRemFormBtn" type="button" class="tap-scale w-full py-2.5 px-4 rounded-xl ${state.showAddReminderForm ? 'bg-slate-200 text-slate-700' : 'bg-brand-600 text-white hover:bg-brand-700'} text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm">
          ${state.showAddReminderForm ? `${ICONS.close} Cancel Reminder Form` : `${ICONS.plus} Add Feedback / Reminder`}
        </button>

        ${
          state.showAddReminderForm
            ? `
          <form id="addReminderForm" class="rounded-2xl bg-white border border-brand-200 p-4 shadow-card space-y-3">
            <div>
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Parent Feedback / Expectation</label>
              <textarea name="remFeedback" rows="2" required placeholder="What did the parent share or expect?" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"></textarea>
            </div>
            <div>
              <label class="block text-[11px] font-semibold text-slate-600 mb-1">Action Needed</label>
              <textarea name="remAction" rows="2" required placeholder="Next step or follow-up action..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"></textarea>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Date Logged</label>
                <input name="remLogged" type="date" value="${todayISO()}" required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600" />
              </div>
              <div>
                <label class="block text-[11px] font-semibold text-slate-600 mb-1">Reminder Date</label>
                <input name="remDate" type="date" value="${todayISO()}" required class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600" />
              </div>
            </div>
            <button type="submit" class="w-full py-2.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold">Save Reminder</button>
          </form>
        `
            : ''
        }

        ${
          reminders.length === 0
            ? `<div class="rounded-2xl bg-white border border-slate-200/80 p-6 text-center text-xs text-slate-500">No parent feedback or reminders yet.</div>`
            : reminders
                .map((rem) => {
                  const meta = getDueBadgeMeta(rem);
                  const isDone = rem.Status === 'Done';
                  return `
              <div class="rounded-2xl bg-white border ${isDone ? 'border-slate-200/70 opacity-80' : 'border-slate-200/90'} p-3.5 shadow-card">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.classes}">${escapeHtml(meta.label)}</span>
                    <span class="text-[11px] text-slate-400 tabular-nums">Due ${escapeHtml(formatDisplayDate(rem.Reminder_Date))}</span>
                  </div>
                  <button type="button" data-delete-rem="${escapeHtml(rem.Note_ID)}" class="text-slate-300 hover:text-rose-600 p-1 -mr-1" aria-label="Delete reminder">
                    ${ICONS.trash}
                  </button>
                </div>
                <div class="mt-2 space-y-1.5 text-xs">
                  <p class="text-slate-600"><span class="font-semibold text-slate-700">Feedback:</span> ${escapeHtml(rem.Feedback_Expectation)}</p>
                  <p class="text-slate-800 ${isDone ? 'line-through text-slate-500' : ''}"><span class="font-semibold text-slate-900">Action:</span> ${escapeHtml(rem.Action_Needed)}</p>
                </div>
                <div class="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span class="text-[10px] text-slate-400 tabular-nums">${escapeHtml(rem.Note_ID)} · Logged ${escapeHtml(formatDisplayDate(rem.Date_Logged))}</span>
                  <button type="button" data-detail-toggle-rem="${escapeHtml(rem.Note_ID)}" class="tap-scale inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold ${isDone ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-emerald-600 text-white hover:bg-emerald-700'}">
                    ${isDone ? 'Reopen' : `${ICONS.check} Mark Done`}
                  </button>
                </div>
              </div>`;
                })
                .join('')
        }
      </div>
    `;
  }

  /* =========================================================
     ADD / EDIT STUDENT MODAL
  ========================================================= */
  function openStudentForm(mode = 'add', studentId = null) {
    const modal = document.getElementById('studentFormModal');
    const title = document.getElementById('studentFormTitle');
    const sfMode = document.getElementById('sfMode');
    const sfOriginalId = document.getElementById('sfOriginalId');

    sfMode.value = mode;
    sfOriginalId.value = studentId || '';

    if (mode === 'edit' && studentId) {
      const s = getStudentById(studentId);
      if (!s) return;
      title.textContent = 'Edit Student';
      document.getElementById('sfSchool').value = s.School;
      document.getElementById('sfClassSec').value = s.Class_Sec;
      document.getElementById('sfRollNo').value = s.Roll_No;
      document.getElementById('sfAdmissionType').value = s.Admission_Type;
      document.getElementById('sfGrade').value = s.Grade;
      document.getElementById('sfStudentName').value = s.Student_Name;
      document.getElementById('sfFatherName').value = s.Father_Name;
      document.getElementById('sfParentPhone').value = s.Parent_Phone;
      state.formTalentSelection = [...(s.Talent_Tags || [])];
    } else {
      title.textContent = 'Add New Student';
      document.getElementById('studentForm').reset();
      document.getElementById('sfSchool').value = state.filters.school || SCHOOLS[0];
      document.getElementById('sfClassSec').value = state.filters.classSec || '4A';
      document.getElementById('sfAdmissionType').value = 'Old';
      document.getElementById('sfGrade').value = 'A';
      state.formTalentSelection = [];
    }

    renderFormTalentChips();
    updateStudentFormPreviews();
    modal.classList.remove('hidden');
  }

  function closeStudentForm() {
    document.getElementById('studentFormModal').classList.add('hidden');
  }

  function renderFormTalentChips() {
    const wrap = document.getElementById('sfTalentChips');
    wrap.innerHTML = TALENT_TAGS.map((tag) => {
      const active = state.formTalentSelection.includes(tag);
      return `<button type="button" data-sf-tag="${escapeHtml(tag)}" class="${chipClass(active)}">${escapeHtml(tag)}</button>`;
    }).join('');

    wrap.querySelectorAll('[data-sf-tag]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const tag = btn.dataset.sfTag;
        if (state.formTalentSelection.includes(tag)) {
          state.formTalentSelection = state.formTalentSelection.filter((t) => t !== tag);
        } else {
          state.formTalentSelection.push(tag);
        }
        renderFormTalentChips();
      })
    );
  }

  function updateStudentFormPreviews() {
    const mode = document.getElementById('sfMode').value;
    const origId = document.getElementById('sfOriginalId').value;
    const school = document.getElementById('sfSchool').value;
    const classSec = document.getElementById('sfClassSec').value;
    const grade = document.getElementById('sfGrade').value;

    const idPreview = mode === 'edit' && origId ? origId : generateStudentId(school, classSec);
    document.getElementById('sfIdPreview').textContent = idPreview;

    const cat = computeCategoryStatus(grade);
    const catEl = document.getElementById('sfCategoryPreview');
    catEl.textContent = cat;
    catEl.className =
      cat === 'Performers'
        ? 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200'
        : 'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200';
  }

  function handleStudentFormSubmit(e) {
    e.preventDefault();
    const mode = document.getElementById('sfMode').value;
    const origId = document.getElementById('sfOriginalId').value;

    const school = document.getElementById('sfSchool').value;
    const classSec = document.getElementById('sfClassSec').value.trim();
    const grade = document.getElementById('sfGrade').value;
    const studentName = document.getElementById('sfStudentName').value.trim();
    const fatherName = document.getElementById('sfFatherName').value.trim();
    const rollNo = document.getElementById('sfRollNo').value.trim();
    const phone = document.getElementById('sfParentPhone').value.trim();

    if (!studentName || !classSec || !phone) {
      showToast('Please fill all required fields', 'error');
      return;
    }

    const record = {
      Student_ID: mode === 'edit' && origId ? origId : generateStudentId(school, classSec),
      School: school,
      Class_Sec: classSec,
      Roll_No: rollNo,
      Student_Name: studentName,
      Father_Name: fatherName,
      Admission_Type: document.getElementById('sfAdmissionType').value,
      Grade: grade,
      Category_Status: computeCategoryStatus(grade),
      Parent_Phone: phone,
      Talent_Tags: [...state.formTalentSelection]
    };

    if (mode === 'edit' && origId) {
      const idx = state.students.findIndex((s) => s.Student_ID === origId);
      if (idx !== -1) state.students[idx] = record;
      saveAllData();
      closeStudentForm();
      showToast(`Updated ${record.Student_Name}`);
      if (state.detailStudentId === origId) renderStudentDetail();
    } else {
      state.students.push(record);
      saveAllData();
      closeStudentForm();
      showToast(`Added ${record.Student_Name} (${record.Student_ID})`);
    }

    renderActiveTab();
    pushSheetUpsert('Students_Master', record);
  }

  function confirmDeleteStudent(student) {
    const logCount = state.logs.filter((l) => l.Student_ID === student.Student_ID).length;
    const remCount = state.reminders.filter((r) => r.Student_ID === student.Student_ID).length;
    openConfirmModal({
      title: `Delete ${student.Student_Name}?`,
      bodyHtml: `This will permanently remove <strong>${escapeHtml(student.Student_ID)}</strong> along with <strong>${logCount}</strong> participation log(s) and <strong>${remCount}</strong> reminder(s).`,
      buttons: [
        { label: 'Cancel' },
        {
          label: 'Delete Student',
          className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700',
          onClick: () => {
            state.students = state.students.filter((s) => s.Student_ID !== student.Student_ID);
            state.logs = state.logs.filter((l) => l.Student_ID !== student.Student_ID);
            state.reminders = state.reminders.filter((r) => r.Student_ID !== student.Student_ID);
            saveAllData();
            closeStudentDetail();
            renderActiveTab();
            showToast(`Deleted ${student.Student_Name}`, 'info');
          }
        }
      ]
    });
  }

  /* =========================================================
     REMINDERS TAB
  ========================================================= */
  function toggleReminderStatus(noteId) {
    const rem = state.reminders.find((r) => r.Note_ID === noteId);
    if (!rem) return;
    rem.Status = rem.Status === 'Done' ? 'Pending' : 'Done';
    saveAllData();
    showToast(rem.Status === 'Done' ? 'Reminder marked Done' : 'Reminder reopened');
    renderActiveTab();
    pushSheetUpsert('Parent_Feedback_Reminders', rem);
  }

  function renderReminders() {
    const container = document.getElementById('view-reminders');
    const pendingCount = state.reminders.filter((r) => r.Status === 'Pending').length;
    const doneCount = state.reminders.filter((r) => r.Status === 'Done').length;
    const allCount = state.reminders.length;

    const filtered = state.reminders
      .filter((r) => {
        if (state.reminderFilter === 'All') return true;
        return r.Status === state.reminderFilter;
      })
      .sort((a, b) => {
        if (state.reminderFilter === 'All' && a.Status !== b.Status) {
          return a.Status === 'Pending' ? -1 : 1;
        }
        return (a.Reminder_Date || '9999-99-99').localeCompare(b.Reminder_Date || '9999-99-99');
      });

    container.innerHTML = `
      <!-- Filter Segmented Bar -->
      <div class="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-200/75 mb-4">
        <button type="button" data-rem-filter="Pending" class="py-2 rounded-xl text-xs font-bold transition-all tabular-nums ${state.reminderFilter === 'Pending' ? 'bg-white text-brand-700 shadow-sm' : 'text-slate-600'}">
          Pending (${pendingCount})
        </button>
        <button type="button" data-rem-filter="Done" class="py-2 rounded-xl text-xs font-bold transition-all tabular-nums ${state.reminderFilter === 'Done' ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600'}">
          Done (${doneCount})
        </button>
        <button type="button" data-rem-filter="All" class="py-2 rounded-xl text-xs font-bold transition-all tabular-nums ${state.reminderFilter === 'All' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}">
          All (${allCount})
        </button>
      </div>

      ${
        filtered.length === 0
          ? `
        <div class="rounded-2xl bg-white border border-slate-200/80 p-8 text-center shadow-card">
          <p class="text-sm font-bold text-slate-800">No ${state.reminderFilter === 'All' ? '' : state.reminderFilter.toLowerCase() + ' '}reminders</p>
          <p class="text-xs text-slate-500 mt-1">Open any student profile in the Students tab to log parent feedback or set a reminder.</p>
        </div>`
          : `
        <div class="space-y-2.5">
          ${filtered
            .map((rem) => {
              const st = getStudentById(rem.Student_ID);
              const meta = getDueBadgeMeta(rem);
              const isDone = rem.Status === 'Done';
              const accentRing =
                !isDone && meta.rank === 0
                  ? 'border-rose-200 bg-rose-50/20'
                  : !isDone && meta.rank === 1
                  ? 'border-amber-200 bg-amber-50/25'
                  : 'border-slate-200/80 bg-white';

              return `
              <article class="rounded-2xl border ${accentRing} p-4 shadow-card">
                <div class="flex items-start justify-between gap-2">
                  <button type="button" data-rem-open-student="${escapeHtml(rem.Student_ID)}" class="text-left min-w-0 flex-1">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold border ${meta.classes}">${escapeHtml(meta.label)}</span>
                      <span class="text-[11px] font-medium text-slate-400 tabular-nums">${escapeHtml(formatDisplayDate(rem.Reminder_Date))}</span>
                    </div>
                    <h3 class="text-[15px] font-bold text-slate-900 mt-1.5 truncate hover:text-brand-700">${escapeHtml(st ? st.Student_Name : rem.Student_ID)}</h3>
                    ${
                      st
                        ? `<p class="text-[11px] text-slate-500">${escapeHtml(st.School)} · ${escapeHtml(st.Class_Sec)} · Roll ${escapeHtml(st.Roll_No)}</p>`
                        : ''
                    }
                  </button>

                  <button type="button" data-rem-toggle="${escapeHtml(rem.Note_ID)}" class="tap-scale shrink-0 inline-flex items-center gap-1 px-3 py-2 rounded-xl text-xs font-bold shadow-sm min-h-[38px] ${isDone ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-emerald-600 text-white hover:bg-emerald-700'}">
                    ${isDone ? 'Reopen' : `${ICONS.check} Mark Done`}
                  </button>
                </div>

                <div class="mt-3 space-y-1.5 text-xs">
                  <p class="text-slate-600 leading-relaxed"><span class="font-semibold text-slate-700">Feedback:</span> ${escapeHtml(rem.Feedback_Expectation)}</p>
                  <p class="text-slate-800 leading-relaxed ${isDone ? 'line-through text-slate-400' : ''}"><span class="font-semibold text-slate-900">Action Needed:</span> ${escapeHtml(rem.Action_Needed)}</p>
                </div>

                <div class="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
                  <span class="text-[10px] text-slate-400 tabular-nums">${escapeHtml(rem.Note_ID)} · Logged ${escapeHtml(formatDisplayDate(rem.Date_Logged))}</span>
                  <div class="flex items-center gap-1.5">
                    ${
                      st
                        ? `
                      <a href="${escapeHtml(getTelHref(st.Parent_Phone))}" class="w-8 h-8 rounded-lg bg-brand-50 text-brand-700 hover:bg-brand-100 flex items-center justify-center" aria-label="Call parent">${ICONS.phone}</a>
                      <a href="${escapeHtml(getWhatsAppHref(st.Parent_Phone, st.Student_Name))}" target="_blank" rel="noopener noreferrer" class="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center" aria-label="WhatsApp parent">${ICONS.whatsapp}</a>
                    `
                        : ''
                    }
                    <button type="button" data-rem-delete="${escapeHtml(rem.Note_ID)}" class="w-8 h-8 rounded-lg bg-slate-50 text-slate-400 hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center" aria-label="Delete reminder">${ICONS.trash}</button>
                  </div>
                </div>
              </article>`;
            })
            .join('')}
        </div>`
      }
    `;

    container.querySelectorAll('[data-rem-filter]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.reminderFilter = btn.dataset.remFilter;
        renderReminders();
      })
    );
    container.querySelectorAll('[data-rem-open-student]').forEach((btn) =>
      btn.addEventListener('click', () => openStudentDetail(btn.dataset.remOpenStudent, 'reminders'))
    );
    container.querySelectorAll('[data-rem-toggle]').forEach((btn) =>
      btn.addEventListener('click', () => toggleReminderStatus(btn.dataset.remToggle))
    );
    container.querySelectorAll('[data-rem-delete]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const id = btn.dataset.remDelete;
        state.reminders = state.reminders.filter((r) => r.Note_ID !== id);
        saveAllData();
        showToast('Reminder deleted', 'info');
        renderActiveTab();
      })
    );
  }

  /* =========================================================
     DATA BACKUP TAB (JSON + GOOGLE SHEETS CSV)
  ========================================================= */
  function renderDataTab() {
    const container = document.getElementById('view-data');
    const lastBackup = localStorage.getItem(STORAGE_KEYS.lastBackup);
    const lastSynced = localStorage.getItem(STORAGE_KEYS.lastSynced);
    const hasSyncUrl = Boolean(getSyncUrl());
    const bytes = estimateStorageBytes();

    container.innerHTML = `
      <!-- LocalStorage Database Status -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card mb-4">
        <div class="flex items-center justify-between gap-2 mb-3">
          <div>
            <h2 class="text-sm font-bold text-slate-900">LocalStorage &amp; Cloud Sync</h2>
            <p class="text-[11px] text-slate-500">${hasSyncUrl ? 'Synced with team Google Sheet' : 'Offline-only (no Sync URL set)'}</p>
          </div>
          <span class="px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 tabular-nums">${formatBytes(bytes)}</span>
        </div>

        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <span class="block text-lg font-bold text-slate-900 tabular-nums">${state.students.length}</span>
            <span class="block text-[11px] font-semibold text-slate-600">Students</span>
          </div>
          <div class="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <span class="block text-lg font-bold text-slate-900 tabular-nums">${state.logs.length}</span>
            <span class="block text-[11px] font-semibold text-slate-600">Logs</span>
          </div>
          <div class="rounded-xl bg-slate-50 border border-slate-100 p-2.5">
            <span class="block text-lg font-bold text-slate-900 tabular-nums">${state.reminders.length}</span>
            <span class="block text-[11px] font-semibold text-slate-600">Reminders</span>
          </div>
        </div>
        <div class="mt-2.5 space-y-1 text-[11px] text-slate-400">
          <p>Last team sync: <span class="font-medium text-emerald-700">${lastSynced ? escapeHtml(lastSynced) : 'Not synced yet'}</span></p>
          <p>Last JSON backup: <span class="font-medium text-slate-600">${lastBackup ? escapeHtml(lastBackup) : 'Not exported yet'}</span></p>
        </div>
        <div class="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button id="pushAllLocalBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-sm">
            ${ICONS.upload} Push All Local Data to Sheet
          </button>
          <button id="dataSyncNowBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-2.5 px-3.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 text-xs font-bold">
            ${ICONS.download} Pull &amp; Merge from Sheet
          </button>
        </div>
      </div>

      <!-- Full JSON Backup -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card mb-4">
        <h2 class="text-sm font-bold text-slate-900">Full Backup (JSON)</h2>
        <p class="text-xs text-slate-500 mt-0.5 mb-3.5">Safely save or restore all 3 linked tables together (<code class="text-[11px] bg-slate-100 px-1 rounded">Students_Master</code>, <code class="text-[11px] bg-slate-100 px-1 rounded">Participation_Log</code>, <code class="text-[11px] bg-slate-100 px-1 rounded">Parent_Feedback_Reminders</code>).</p>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button id="exportJsonBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white text-xs font-bold shadow-sm">
            ${ICONS.download} Export Full Backup (JSON)
          </button>
          <button id="importJsonBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs font-bold">
            ${ICONS.upload} Import Backup (JSON)
          </button>
        </div>
      </div>

      <!-- Google Sheets CSV Sync -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card mb-4">
        <h2 class="text-sm font-bold text-slate-900">Google Sheets CSV (All Sections &amp; Master)</h2>
        <p class="text-xs text-slate-500 mt-0.5 mb-3">Upload raw <strong>"All Sections"</strong> exports directly (auto-skips titles, detects section rows, maps Status/Grades) or exact <code class="text-[11px] bg-slate-100 px-1 rounded">Students_Master</code> CSVs.</p>

        <div class="mb-3">
          <label for="csvImportSchoolSelect" class="block text-xs font-semibold text-slate-700 mb-1">Select School for CSV Import</label>
          <select id="csvImportSchoolSelect" class="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/25 focus:border-emerald-600">
            ${SCHOOLS.map(
              (sc) => `<option value="${escapeHtml(sc)}" ${state.csvImportSchool === sc ? 'selected' : ''}>${escapeHtml(sc)}</option>`
            ).join('')}
          </select>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button id="importCsvBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm">
            ${ICONS.upload} Import Students CSV
          </button>
          <button id="exportCsvBtn" type="button" class="tap-scale inline-flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-300 text-xs font-bold">
            ${ICONS.download} Export CSV
          </button>
        </div>
        <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <button id="downloadCsvTemplateBtn" type="button" class="text-xs font-semibold text-brand-700 hover:underline inline-flex items-center gap-1">
            ${ICONS.download} Download CSV Template
          </button>
          <span class="text-[10px] text-slate-400">IDs: <code class="bg-slate-100 px-1 rounded">[CODE]-[Class]-[Roll]</code></span>
        </div>
      </div>

      <!-- Install on Android -->
      <div class="rounded-2xl bg-brand-50/70 border border-brand-200/80 p-4 shadow-card mb-4">
        <h2 class="text-sm font-bold text-brand-900">Install on Android Home Screen</h2>
        <p class="text-xs text-brand-800/90 mt-1 leading-relaxed">
          Open this app in Chrome on Android, tap the <strong>⋮ menu</strong>, and choose <strong>“Add to Home screen”</strong> or <strong>“Install app”</strong>. Once cached, it works completely offline.
        </p>
        ${
          state.deferredInstallPrompt
            ? `<button id="pwaInstallBtn" type="button" class="tap-scale mt-3 inline-flex items-center gap-2 py-2.5 px-4 rounded-xl bg-brand-600 text-white text-xs font-bold shadow-sm">Install App Now</button>`
            : ''
        }
      </div>

      <!-- Maintenance -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card">
        <h2 class="text-sm font-bold text-slate-900 mb-3">Reset &amp; Maintenance</h2>
        <div class="flex flex-wrap gap-2">
          <button id="restoreDemoBtn" type="button" class="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            Restore 3 Sample Students
          </button>
          <button id="clearAllDataBtn" type="button" class="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 hover:bg-rose-100">
            Clear All Data
          </button>
        </div>
      </div>
    `;

    container.querySelector('#pushAllLocalBtn').addEventListener('click', () => {
      pushAllLocalDataToSheet();
    });
    container.querySelector('#dataSyncNowBtn').addEventListener('click', () => {
      syncFromGoogleSheets();
    });
    container.querySelector('#exportJsonBtn').addEventListener('click', exportFullBackupJson);
    container.querySelector('#importJsonBtn').addEventListener('click', () => {
      document.getElementById('importJsonInput').value = '';
      document.getElementById('importJsonInput').click();
    });
    container.querySelector('#csvImportSchoolSelect').addEventListener('change', (e) => {
      state.csvImportSchool = e.target.value;
    });
    container.querySelector('#exportCsvBtn').addEventListener('click', exportStudentsCsv);
    container.querySelector('#importCsvBtn').addEventListener('click', () => {
      document.getElementById('importCsvInput').value = '';
      document.getElementById('importCsvInput').click();
    });
    container.querySelector('#downloadCsvTemplateBtn').addEventListener('click', downloadCsvTemplate);

    const installBtn = container.querySelector('#pwaInstallBtn');
    if (installBtn) {
      installBtn.addEventListener('click', async () => {
        if (!state.deferredInstallPrompt) return;
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
        renderDataTab();
      });
    }

    container.querySelector('#restoreDemoBtn').addEventListener('click', () => {
      openConfirmModal({
        title: 'Restore Sample Data?',
        bodyHtml: 'This will replace your current records with the 3 starter students, sample participation logs, and 1 reminder due today. Export a JSON backup first if you want to keep your current data.',
        buttons: [
          { label: 'Cancel' },
          {
            label: 'Restore Samples',
            className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-brand-600 text-white hover:bg-brand-700',
            onClick: () => {
              const seed = createSeedData();
              state.students = seed.students;
              state.logs = seed.logs;
              state.reminders = seed.reminders;
              saveAllData();
              renderActiveTab();
              showToast('Sample data restored');
            }
          }
        ]
      });
    });

    container.querySelector('#clearAllDataBtn').addEventListener('click', () => {
      openConfirmModal({
        title: 'Clear All Local Data?',
        bodyHtml: 'This permanently deletes all students, participation logs, and reminders stored in this browser. Make sure you have exported a backup first.',
        buttons: [
          { label: 'Cancel' },
          {
            label: 'Delete Everything',
            className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-rose-600 text-white hover:bg-rose-700',
            onClick: () => {
              state.students = [];
              state.logs = [];
              state.reminders = [];
              saveAllData();
              renderActiveTab();
              showToast('All data cleared', 'info');
            }
          }
        ]
      });
    });
  }

  /* =========================================================
     JSON EXPORT & IMPORT
  ========================================================= */
  function exportFullBackupJson() {
    const payload = {
      app: 'School Assistant PWA',
      schema_version: '1.0',
      exported_at: new Date().toISOString(),
      Students_Master: state.students,
      Participation_Log: state.logs,
      Parent_Feedback_Reminders: state.reminders
    };
    const filename = `school-assistant-backup-${todayISO()}.json`;
    triggerDownload(filename, JSON.stringify(payload, null, 2), 'application/json');
    const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    localStorage.setItem(STORAGE_KEYS.lastBackup, stamp);
    showToast('Full JSON backup exported');
    renderDataTab();
  }

  function handleJsonFileSelected(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        if (
          !parsed ||
          !Array.isArray(parsed.Students_Master) ||
          !Array.isArray(parsed.Participation_Log) ||
          !Array.isArray(parsed.Parent_Feedback_Reminders)
        ) {
          showToast('Invalid backup file format', 'error');
          return;
        }

        const inStudents = parsed.Students_Master.map(normalizeStudentRecord).filter((s) => s.Student_ID && s.Student_Name);
        const inLogs = parsed.Participation_Log.filter((l) => l && l.Log_ID && l.Student_ID);
        const inRems = parsed.Parent_Feedback_Reminders.filter((r) => r && r.Note_ID && r.Student_ID);

        openConfirmModal({
          title: 'Import JSON Backup',
          bodyHtml: `
            <p class="mb-2">Found valid backup data:</p>
            <ul class="text-xs space-y-1 bg-slate-50 rounded-xl p-3 border border-slate-200">
              <li><strong>${inStudents.length}</strong> students in <code>Students_Master</code></li>
              <li><strong>${inLogs.length}</strong> logs in <code>Participation_Log</code></li>
              <li><strong>${inRems.length}</strong> notes in <code>Parent_Feedback_Reminders</code></li>
            </ul>
            <p class="mt-2.5 text-xs text-slate-500">Choose whether to replace all existing records or merge into current data.</p>
          `,
          buttons: [
            { label: 'Cancel' },
            {
              label: 'Merge',
              className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700',
              onClick: () => {
                mergeByKey(state.students, inStudents, 'Student_ID');
                mergeByKey(state.logs, inLogs, 'Log_ID');
                mergeByKey(state.reminders, inRems, 'Note_ID');
                saveAllData();
                renderActiveTab();
                showToast('Backup merged successfully');
              }
            },
            {
              label: 'Replace All',
              className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-brand-600 text-white hover:bg-brand-700',
              onClick: () => {
                state.students = inStudents;
                state.logs = inLogs;
                state.reminders = inRems;
                saveAllData();
                renderActiveTab();
                showToast('Backup restored successfully');
              }
            }
          ]
        });
      } catch {
        showToast('Could not parse JSON file', 'error');
      }
    };
    reader.readAsText(file);
  }

  function mergeByKey(target, incoming, key) {
    incoming.forEach((item) => {
      const idx = target.findIndex((existing) => existing[key] === item[key]);
      if (idx !== -1) target[idx] = item;
      else target.push(item);
    });
  }

  /* =========================================================
     CSV EXPORT & IMPORT (EXACT Students_Master COLUMNS)
  ========================================================= */
  function escapeCsvCell(value) {
    const str = String(value ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportStudentsCsv() {
    const rows = [CSV_COLUMNS.map(escapeCsvCell).join(',')];
    state.students.forEach((s) => {
      const line = [
        s.Student_ID,
        s.School,
        s.Class_Sec,
        s.Roll_No,
        s.Student_Name,
        s.Father_Name,
        s.Admission_Type,
        s.Grade,
        computeCategoryStatus(s.Grade),
        s.Parent_Phone,
        (s.Talent_Tags || []).join(' | ')
      ]
        .map(escapeCsvCell)
        .join(',');
      rows.push(line);
    });
    // Include UTF-8 BOM so Excel/Google Sheets open smoothly
    const csvContent = '\uFEFF' + rows.join('\r\n');
    triggerDownload(`Students_Master-${todayISO()}.csv`, csvContent, 'text/csv;charset=utf-8');
    showToast(`Exported ${state.students.length} students to CSV`);
  }

  function downloadCsvTemplate() {
    const example = [
      '',
      'LHPS Bhiwani',
      '4A',
      '25',
      'Kabir Singh',
      'Manoj Singh',
      'New',
      'A',
      'Performers',
      '9812300000',
      'Anchoring | Speaking'
    ]
      .map(escapeCsvCell)
      .join(',');
    const csvContent = '\uFEFF' + CSV_COLUMNS.join(',') + '\r\n' + example;
    triggerDownload('Students_Master_Template.csv', csvContent, 'text/csv;charset=utf-8');
    showToast('CSV template downloaded');
  }

  function parseCsvRFC4180(text) {
    const cleaned = text.replace(/^\uFEFF/, '');
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      const next = cleaned[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(cell);
          cell = '';
        } else if (ch === '\r' && next === '\n') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
          i++;
        } else if (ch === '\n' || ch === '\r') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    return rows.filter((r) => r.some((c) => c.trim() !== ''));
  }

  function sanitizeClassForImportId(classSec) {
    const clean = String(classSec || '')
      .replace(/\s+/g, '')
      .replace(/[^A-Za-z0-9]/g, '');
    return clean || 'GEN';
  }

  function sanitizeRollForImportId(rollNo, fallbackNum) {
    const raw = String(rollNo || '').trim();
    if (!raw) return String(fallbackNum);
    if (/^\d+$/.test(raw)) return String(parseInt(raw, 10));
    const clean = raw.replace(/[^A-Za-z0-9]/g, '');
    return clean || String(fallbackNum);
  }

  function buildImportStudentId(school, classSec, rollNo, fallbackNum) {
    return `${getSchoolCode(school)}-${sanitizeClassForImportId(classSec)}-${sanitizeRollForImportId(rollNo, fallbackNum)}`;
  }

  function normalizeCsvHeaderToken(cell) {
    return String(cell || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '');
  }

  function buildFlexibleColumnMap(row) {
    const map = {};
    row.forEach((cell, idx) => {
      const tok = normalizeCsvHeaderToken(cell);
      if (!tok) return;

      if (map.studentId === undefined && (tok === 'studentid' || tok === 'id' && row.some((c) => normalizeCsvHeaderToken(c) === 'studentname'))) {
        map.studentId = idx;
      } else if (map.rollExact === undefined && (tok === 'rollno' || tok === 'rollnumber' || tok === 'roll')) {
        map.rollExact = idx;
      } else if (map.sno === undefined && (tok === 'sno' || tok === 'srno' || tok === 'serialno' || tok === 'serialnumber' || tok === 'serial' || tok === 'slno')) {
        map.sno = idx;
      } else if (map.name === undefined && (tok === 'studentname' || tok === 'name' || tok === 'pupilname' || tok === 'candidatename' || tok === 'names')) {
        map.name = idx;
      } else if (map.father === undefined && (tok === 'fathername' || tok === 'fathersname' || tok === 'father' || tok === 'parentname')) {
        map.father = idx;
      } else if (map.admission === undefined && (tok === 'admissiontype' || tok === 'admission' || tok === 'joining' || tok === 'joiningstatus' || tok === 'admtype' || tok === 'adm' || tok === 'oldnew' || tok === 'joiningtype')) {
        map.admission = idx;
      } else if (map.grade === undefined && (tok === 'grade' || tok === 'grades')) {
        map.grade = idx;
      } else if (map.status === undefined && (tok === 'status' || tok === 'categorystatus' || tok === 'category' || tok === 'performance' || tok === 'performancestatus' || tok === 'result')) {
        map.status = idx;
      } else if (map.phone === undefined && (tok === 'parentphone' || tok === 'phone' || tok === 'phoneno' || tok === 'mobile' || tok === 'mobileno' || tok === 'contact' || tok === 'contactno' || tok === 'whatsapp')) {
        map.phone = idx;
      } else if (map.school === undefined && tok === 'school') {
        map.school = idx;
      } else if (map.classSec === undefined && (tok === 'classsec' || tok === 'classsection' || tok === 'section' || tok === 'class' || tok === 'cls')) {
        map.classSec = idx;
      } else if (map.talentTags === undefined && (tok === 'talenttags' || tok === 'tags' || tok === 'talents' || tok === 'skills')) {
        map.talentTags = idx;
      }
    });

    if (map.rollExact !== undefined) map.roll = map.rollExact;
    else if (map.sno !== undefined) map.roll = map.sno;
    return map;
  }

  function isFlexibleHeaderRow(row) {
    const map = buildFlexibleColumnMap(row);
    const hasName = map.name !== undefined;
    const hasRollOrId = map.roll !== undefined || map.studentId !== undefined;
    return hasName && hasRollOrId;
  }

  function isSummaryOrNoiseRow(text) {
    const lower = String(text || '').trim().toLowerCase();
    if (!lower) return true;
    if (/^(grand\s*total|sub\s*total|subtotal|total\b|summary\b|count\b|note\s*[:\-]|remarks\s*[:\-]|prepared\s+by|date\s*[:\-]|all\s+sections?\b|school\s*[:\-]|signature|performers?\s*[:\-]|less\s*performers?\s*[:\-]|page\s+\d)/i.test(lower)) {
      return true;
    }
    return false;
  }

  function cleanSectionLabel(raw) {
    let label = String(raw || '').trim();
    // Strip trailing "(33 students)", "(28)", "- 30 students", etc.
    label = label
      .replace(/\(\s*\d+\s*(?:students?|studs?|boys?|girls?|total|entries?|records?)?\s*\)/gi, '')
      .replace(/[-–—:]\s*\d+\s*(?:students?|studs?)\s*$/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/^[:\-–—\s]+|[:\-–—\s]+$/g, '')
      .trim();
    return label;
  }

  function detectSectionHeader(row, colMap) {
    if (!Array.isArray(row)) return null;
    if (colMap && isFlexibleHeaderRow(row)) return null;

    // If a Name column exists and is populated, this is likely a student row (not a section banner)
    const nameVal = colMap && colMap.name !== undefined ? String(row[colMap.name] || '').trim() : '';
    if (nameVal) return null;

    const nonEmpty = row.map((c) => String(c || '').trim()).filter(Boolean);
    if (nonEmpty.length === 0) return null;

    // Ignore rows with many populated cells that look like summary metrics instead of merged section banners
    if (nonEmpty.length > 2) return null;

    const primary = nonEmpty[0];
    if (primary.length > 50 || isSummaryOrNoiseRow(primary)) return null;

    // Explicit keyword prefix: "Section 4A (33 students)", "Section: 1st Rose", "Class 7E", "Sec - 1A"
    const prefixMatch = primary.match(/^(?:section|sec|class|cls|std)\.?\s*[:\-–—]?\s*(.+)$/i);
    if (prefixMatch) {
      const cleaned = cleanSectionLabel(prefixMatch[1]);
      if (cleaned && cleaned.length <= 24 && !isSummaryOrNoiseRow(cleaned)) {
        return cleaned;
      }
      return null;
    }

    // Standalone section/class name when Name column is empty: "1A", "4B", "7E", "1st Rose", "UKG", "Nur"
    const standaloneCandidate = cleanSectionLabel(primary);
    if (
      standaloneCandidate &&
      standaloneCandidate.length <= 20 &&
      /^(?:nur|nursery|lkg|ukg|prep)(?:\s*[A-Za-z0-9]+)?$/i.test(standaloneCandidate)
    ) {
      return standaloneCandidate;
    }

    if (
      standaloneCandidate &&
      standaloneCandidate.length <= 20 &&
      /^\d{1,2}(?:st|nd|rd|th)?\s*[-–—]?\s*[A-Za-z][A-Za-z0-9\s]{0,14}$/i.test(standaloneCandidate) &&
      !/^\d+\s*(?:students?|boys?|girls?|total|performers?|less)$/i.test(standaloneCandidate)
    ) {
      return standaloneCandidate;
    }

    return null;
  }

  function parseAdmissionTypeFlexible(raw) {
    const val = String(raw || '').trim();
    if (!val) return 'Old';
    const exact = ADMISSION_TYPES.find((a) => a.toLowerCase() === val.toLowerCase());
    if (exact) return exact;

    const lower = val.toLowerCase().replace(/[\s_]+/g, ' ');
    if (/pre[\s\-]*nur/i.test(lower)) return 'Pre-Nur';
    if (lower.includes('lkg')) return 'LKG';
    if (lower.includes('ukg')) return 'UKG';
    if (lower.includes('nur')) return 'Nur';

    const classNumMatch = lower.match(/\b([1-9])(?:st|nd|rd|th)?\b/);
    if (classNumMatch) {
      const ordinals = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', 6: '6th', 7: '7th', 8: '8th', 9: '9th' };
      return ordinals[classNumMatch[1]];
    }

    if (lower.includes('new') || lower.includes('fresh') || lower.includes('join')) return 'New';
    if (lower.includes('old') || lower.includes('exist') || lower.includes('continu')) return 'Old';
    return val;
  }

  function parseStatusAndGrade(statusRaw, gradeRaw) {
    const s = String(statusRaw || '').trim();
    const g = String(gradeRaw || '').trim();

    const extractLetterGrade = (val) => {
      const up = String(val || '').trim().toUpperCase();
      if (GRADES.includes(up)) return up;
      const m = up.match(/^(A\+|B\+|A|B|C)\b/);
      return m ? m[1] : null;
    };

    const gLetter = extractLetterGrade(g);
    const sLetter = extractLetterGrade(s);
    const combinedLower = `${s} ${g}`.toLowerCase();

    // Explicit letter grade in Grade column takes priority
    if (gLetter) {
      return {
        Grade: gLetter,
        Category_Status: computeCategoryStatus(gLetter)
      };
    }

    // Explicit "Less" / "Less performers"
    if (combinedLower.includes('less')) {
      return {
        Grade: 'C',
        Category_Status: 'Less performers'
      };
    }

    // Explicit "Performers" (and not "Less")
    if (combinedLower.includes('performer')) {
      return {
        Grade: 'B',
        Category_Status: 'Performers'
      };
    }

    // Letter grade placed in the Status column
    if (sLetter) {
      return {
        Grade: sLetter,
        Category_Status: computeCategoryStatus(sLetter)
      };
    }

    // Fallback default
    return {
      Grade: 'B',
      Category_Status: 'Performers'
    };
  }

  function parseStudentsCsvSmart(text, selectedSchool) {
    const rows = parseCsvRFC4180(String(text || ''));
    if (rows.length === 0) {
      return { error: 'CSV file is empty.' };
    }

    const schoolDefault = selectedSchool || SCHOOLS[0];
    let colMap = null;
    let currentSection = '';
    let isStandardMaster = false;
    let skippedRows = 0;
    let duplicatesInFile = 0;

    const imported = [];
    const seenIds = new Set();
    const sectionCounts = {};
    const sectionAutoRoll = {};

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];

      // Before locating the main header row, capture any section banner and skip title/summary rows
      if (!colMap) {
        if (isFlexibleHeaderRow(r)) {
          colMap = buildFlexibleColumnMap(r);
          isStandardMaster = colMap.studentId !== undefined && colMap.classSec !== undefined;
          continue;
        }
        const earlySec = detectSectionHeader(r, null);
        if (earlySec) currentSection = earlySec;
        continue;
      }

      // Skip repeated column header rows inside merged multi-section exports (and refresh column map in case columns changed)
      if (isFlexibleHeaderRow(r)) {
        colMap = buildFlexibleColumnMap(r);
        continue;
      }

      // Check for section header rows (e.g., "Section 4A (33 students)", "Section: 1st Rose", or "1A")
      const detectedSec = detectSectionHeader(r, colMap);
      if (detectedSec) {
        currentSection = detectedSec;
        continue;
      }

      const studentName = colMap.name !== undefined ? String(r[colMap.name] || '').trim() : '';
      const rollRawCheck = colMap.roll !== undefined ? String(r[colMap.roll] || '').trim() : '';
      if (
        !studentName ||
        isSummaryOrNoiseRow(studentName) ||
        (rollRawCheck && isSummaryOrNoiseRow(rollRawCheck)) ||
        /^\d+\s*(?:students?|boys?|girls?|total)?$/i.test(studentName)
      ) {
        skippedRows++;
        continue;
      }

      const rollRaw = colMap.roll !== undefined ? String(r[colMap.roll] || '').trim() : '';
      const rowSchool = (colMap.school !== undefined ? String(r[colMap.school] || '').trim() : '') || '';
      const school = isStandardMaster && rowSchool ? rowSchool : schoolDefault;

      const rowClass = colMap.classSec !== undefined ? String(r[colMap.classSec] || '').trim() : '';
      const classSec = rowClass || currentSection || 'GEN';

      sectionAutoRoll[classSec] = (sectionAutoRoll[classSec] || 0) + 1;
      const fallbackNum = sectionAutoRoll[classSec];
      const rollNo = rollRaw || String(fallbackNum);

      const rawId = colMap.studentId !== undefined ? String(r[colMap.studentId] || '').trim() : '';
      const studentId = rawId || buildImportStudentId(school, classSec, rollNo, fallbackNum);

      if (seenIds.has(studentId)) {
        duplicatesInFile++;
        continue;
      }
      seenIds.add(studentId);

      const admissionRaw = colMap.admission !== undefined ? String(r[colMap.admission] || '').trim() : '';
      const statusRaw = colMap.status !== undefined ? String(r[colMap.status] || '').trim() : '';
      const gradeRaw = colMap.grade !== undefined ? String(r[colMap.grade] || '').trim() : '';
      const { Grade, Category_Status } = parseStatusAndGrade(statusRaw, gradeRaw);

      const rec = {
        Student_ID: studentId,
        School: school,
        Class_Sec: classSec,
        Roll_No: rollNo,
        Student_Name: studentName,
        Father_Name: colMap.father !== undefined ? String(r[colMap.father] || '').trim() : '',
        Admission_Type: parseAdmissionTypeFlexible(admissionRaw),
        Grade,
        Category_Status,
        Parent_Phone: colMap.phone !== undefined ? String(r[colMap.phone] || '').trim() : '',
        Talent_Tags: colMap.talentTags !== undefined ? normalizeTalentTags(r[colMap.talentTags]) : []
      };

      imported.push(rec);
      sectionCounts[classSec] = (sectionCounts[classSec] || 0) + 1;
    }

    if (!colMap) {
      return { error: 'Could not find a header row containing "S.No." (or "Roll No.") and "Name".' };
    }
    if (imported.length === 0) {
      return { error: 'No valid student rows were found below the header row.' };
    }

    return {
      students: imported,
      school: schoolDefault,
      sectionCounts,
      sectionList: Object.keys(sectionCounts),
      performersCount: imported.filter((s) => s.Category_Status === 'Performers').length,
      lessPerformersCount: imported.filter((s) => s.Category_Status === 'Less performers').length,
      skippedRows,
      duplicatesInFile,
      isStandardMaster
    };
  }

  function handleCsvFileSelected(file) {
    if (!file) return;
    const schoolSelect = document.getElementById('csvImportSchoolSelect');
    const selectedSchool = (schoolSelect && schoolSelect.value) || state.csvImportSchool || SCHOOLS[0];
    state.csvImportSchool = selectedSchool;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const result = parseStudentsCsvSmart(String(reader.result || ''), selectedSchool);
        if (result.error) {
          showToast(result.error, 'error');
          return;
        }

        const existingIds = new Set(state.students.map((s) => s.Student_ID));
        const duplicatesInDb = result.students.filter((s) => existingIds.has(s.Student_ID));
        const newCount = result.students.length - duplicatesInDb.length;
        const secCount = result.sectionList.length;

        const sectionChipsHtml = result.sectionList
          .map(
            (sec) =>
              `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">${escapeHtml(sec)} <span class="text-slate-400 tabular-nums">(${result.sectionCounts[sec]})</span></span>`
          )
          .join('');

        const sampleRowsHtml = result.students
          .slice(0, 6)
          .map(
            (s) => `
            <tr class="border-t border-slate-100">
              <td class="py-1.5 pr-2 font-mono text-[10px] text-slate-500 whitespace-nowrap">${escapeHtml(s.Student_ID)}</td>
              <td class="py-1.5 pr-2 font-semibold text-slate-800">${escapeHtml(s.Student_Name)}</td>
              <td class="py-1.5 pr-2 text-slate-600 whitespace-nowrap">${escapeHtml(s.Class_Sec)}</td>
              <td class="py-1.5 whitespace-nowrap">
                <span class="px-1.5 py-0.5 rounded-full text-[10px] font-bold ${s.Category_Status === 'Performers' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}">${escapeHtml(s.Category_Status === 'Performers' ? 'Performer' : 'Less perf.')}</span>
              </td>
            </tr>`
          )
          .join('');

        openConfirmModal({
          title: 'CSV Import Preview',
          bodyHtml: `
            <div class="rounded-xl bg-brand-50 border border-brand-200 p-3 text-xs text-brand-900 font-semibold leading-snug">
              Found <strong>${result.students.length}</strong> student${result.students.length === 1 ? '' : 's'} across <strong>${secCount}</strong> section${secCount === 1 ? '' : 's'} (<span class="text-emerald-700">${result.performersCount} Performers</span>, <span class="text-rose-700">${result.lessPerformersCount} Less performers</span>) for <strong>${escapeHtml(selectedSchool)}</strong>
            </div>

            <div class="mt-2.5 flex flex-wrap gap-1">${sectionChipsHtml}</div>

            ${
              duplicatesInDb.length > 0
                ? `
              <div class="mt-3 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
                <p class="font-semibold">${duplicatesInDb.length} matching Student_ID${duplicatesInDb.length === 1 ? '' : 's'} already exist in LocalStorage (${newCount} brand new).</p>
                <label class="mt-2 flex items-start gap-2 cursor-pointer select-none">
                  <input id="csvOverwriteDuplicatesChk" type="checkbox" class="mt-0.5 rounded border-amber-400 text-brand-600 focus:ring-brand-500" />
                  <span class="text-[11px] leading-snug">Overwrite / update existing students with matching <code>Student_ID</code> (leave unchecked to skip duplicates)</span>
                </label>
              </div>`
                : ''
            }

            ${
              result.duplicatesInFile > 0
                ? `<p class="mt-2 text-[11px] text-amber-700">Skipped ${result.duplicatesInFile} duplicate ID row(s) inside the CSV file.</p>`
                : ''
            }

            <div class="mt-3">
              <p class="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">Sample Preview (${Math.min(6, result.students.length)} of ${result.students.length})</p>
              <div class="overflow-x-auto rounded-xl border border-slate-200 bg-white px-2.5">
                <table class="w-full text-left text-[11px]">
                  <thead>
                    <tr class="text-[10px] text-slate-400 uppercase">
                      <th class="py-1.5 pr-2">ID</th>
                      <th class="py-1.5 pr-2">Name</th>
                      <th class="py-1.5 pr-2">Class</th>
                      <th class="py-1.5">Status</th>
                    </tr>
                  </thead>
                  <tbody>${sampleRowsHtml}</tbody>
                </table>
              </div>
            </div>
            <p class="mt-2.5 text-[11px] text-slate-500">Existing students from other schools will <strong>not</strong> be deleted.</p>
          `,
          buttons: [
            { label: 'Cancel' },
            {
              label: 'Confirm Import',
              className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
              onClick: () => {
                const overwriteChk = document.getElementById('csvOverwriteDuplicatesChk');
                const overwrite = Boolean(overwriteChk && overwriteChk.checked);
                let added = 0;
                let updated = 0;
                let skippedDupes = 0;
                const recordsToSync = [];

                result.students.forEach((incoming) => {
                  const idx = state.students.findIndex((existing) => existing.Student_ID === incoming.Student_ID);
                  if (idx !== -1) {
                    if (overwrite) {
                      const mergedRec = {
                        ...incoming,
                        // Preserve any existing parent phone/father/tags if CSV left them blank
                        Father_Name: incoming.Father_Name || state.students[idx].Father_Name || '',
                        Parent_Phone: incoming.Parent_Phone || state.students[idx].Parent_Phone || '',
                        Talent_Tags:
                          incoming.Talent_Tags && incoming.Talent_Tags.length > 0
                            ? [...new Set([...(state.students[idx].Talent_Tags || []), ...incoming.Talent_Tags])]
                            : state.students[idx].Talent_Tags || []
                      };
                      state.students[idx] = mergedRec;
                      recordsToSync.push(mergedRec);
                      updated++;
                    } else {
                      skippedDupes++;
                    }
                  } else {
                    state.students.push(incoming);
                    recordsToSync.push(incoming);
                    added++;
                  }
                });

                saveAllData();
                renderActiveTab();

                const msgParts = [];
                if (added > 0) msgParts.push(`Added ${added}`);
                if (updated > 0) msgParts.push(`updated ${updated}`);
                if (skippedDupes > 0) msgParts.push(`skipped ${skippedDupes} duplicate${skippedDupes === 1 ? '' : 's'}`);
                showToast(msgParts.length > 0 ? msgParts.join(', ') : 'No new students added');

                if (recordsToSync.length > 0) {
                  pushSheetBulkUpsert('Students_Master', recordsToSync, { batchSize: 50 });
                }
              }
            }
          ]
        });
      } catch (err) {
        showToast(err?.message || 'Error reading CSV file', 'error');
      }
    };
    reader.readAsText(file);
  }

  /* =========================================================
     GOOGLE SHEETS LIVE TEAM SYNC (APPS SCRIPT WEB APP)
  ========================================================= */
  function getSyncUrl() {
    const stored = localStorage.getItem(STORAGE_KEYS.syncUrl);
    if (stored === null) return DEFAULT_SYNC_URL;
    return stored.trim();
  }

  function normalizeDateToISO(val) {
    if (!val && val !== 0) return '';
    const str = String(val).trim();
    if (!str) return '';
    // Match exact YYYY-MM-DD prefix first (handles plain dates cleanly)
    const direct = str.match(/^(\d{4}-\d{2}-\d{2})$/);
    if (direct) return direct[1];
    // Handle Google Sheets ISO timestamp (e.g. 2026-12-27T00:00:00.000Z) in local timezone
    const dt = new Date(str);
    if (!Number.isNaN(dt.getTime())) {
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return str;
  }

  function normalizeLogRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const logId = String(raw.Log_ID ?? '').trim();
    const studentId = String(raw.Student_ID ?? '').trim();
    if (!logId || !studentId) return null;
    return {
      Log_ID: logId,
      Student_ID: studentId,
      Date: normalizeDateToISO(raw.Date) || todayISO(),
      Event_or_Activity: String(raw.Event_or_Activity ?? 'Special Event').trim() || 'Special Event',
      Pillar_Role: String(raw.Pillar_Role ?? 'Performance').trim() || 'Performance',
      Remarks: String(raw.Remarks ?? '').trim()
    };
  }

  function normalizeReminderRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const noteId = String(raw.Note_ID ?? '').trim();
    const studentId = String(raw.Student_ID ?? '').trim();
    if (!noteId || !studentId) return null;
    const statusStr = String(raw.Status ?? 'Pending').trim().toLowerCase();
    return {
      Note_ID: noteId,
      Student_ID: studentId,
      Date_Logged: normalizeDateToISO(raw.Date_Logged) || todayISO(),
      Feedback_Expectation: String(raw.Feedback_Expectation ?? '').trim(),
      Action_Needed: String(raw.Action_Needed ?? '').trim(),
      Reminder_Date: normalizeDateToISO(raw.Reminder_Date) || todayISO(),
      Status: statusStr === 'done' ? 'Done' : 'Pending'
    };
  }

  function serializeRecordForSheet(sheetName, record) {
    const copy = { ...record };
    if (sheetName === 'Students_Master') {
      copy.Talent_Tags = Array.isArray(record.Talent_Tags)
        ? record.Talent_Tags.join(', ')
        : String(record.Talent_Tags || '').trim();
      copy.Category_Status = computeCategoryStatus(record.Grade);
    }
    return copy;
  }

  function setHeaderSyncUI(isSpinning) {
    const btn = document.getElementById('headerSyncBtn');
    const icon = document.getElementById('headerSyncIcon');
    const label = document.getElementById('headerSyncLabel');
    if (btn) btn.disabled = Boolean(isSpinning);
    if (icon) icon.classList.toggle('animate-spin', Boolean(isSpinning));
    if (label) {
      label.innerHTML = isSpinning ? 'Syncing…' : 'Sync<span class="hidden sm:inline"> Now</span>';
    }
  }

  function mergeTableRecords(localArr, remoteArr, key) {
    const merged = Array.isArray(localArr) ? localArr.map((item) => ({ ...item })) : [];
    const indexById = new Map();
    merged.forEach((item, idx) => {
      if (item && item[key] !== undefined && item[key] !== '') {
        indexById.set(String(item[key]), idx);
      }
    });

    const remoteIds = new Set();
    let updatedFromRemote = 0;
    let addedFromRemote = 0;

    (Array.isArray(remoteArr) ? remoteArr : []).forEach((rec) => {
      const id = String(rec?.[key] ?? '').trim();
      if (!id) return;
      remoteIds.add(id);
      if (indexById.has(id)) {
        merged[indexById.get(id)] = rec;
        updatedFromRemote++;
      } else {
        indexById.set(id, merged.length);
        merged.push(rec);
        addedFromRemote++;
      }
    });

    const localOnlyCount = merged.filter((item) => {
      const id = String(item?.[key] ?? '').trim();
      return id && !remoteIds.has(id);
    }).length;

    return { merged, updatedFromRemote, addedFromRemote, localOnlyCount };
  }

  async function assertAppsScriptResponseOk(response, label) {
    if (!response.ok) {
      throw new Error(`${label} failed (HTTP ${response.status} ${response.statusText || ''})`.trim());
    }
    const raw = await response.text().catch(() => '');
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (parsed.ok === false || parsed.status === 'error' || (typeof parsed.error === 'string' && parsed.error.trim())) {
          const msg = parsed.error || parsed.message || 'Script returned an error';
          throw new Error(`${label}: ${msg}`);
        }
      }
      return parsed;
    } catch (err) {
      // Re-throw explicit Apps Script error payloads
      if (err && err.message && err.message.startsWith(`${label}:`)) throw err;
      // Non-JSON 200 HTML error page from Apps Script
      if (/<!doctype html|<html/i.test(raw)) {
        throw new Error(`${label}: Apps Script returned an HTML error page (check Web App permissions)`);
      }
      return null;
    }
  }

  /* =========================================================
     SYNC PROGRESS MODAL HELPERS
  ========================================================= */
  function openSyncProgressModal({ title, subtitle, totalBatches, totalRecords }) {
    const modal = document.getElementById('syncProgressModal');
    if (!modal) return;
    document.getElementById('syncProgressTitle').textContent = title || 'Uploading to Google Sheets…';
    document.getElementById('syncProgressSubtitle').textContent = subtitle || `Uploading batch 1 of ${totalBatches} to Google Sheets...`;
    document.getElementById('syncProgressStepText').textContent = `Batch 0 of ${totalBatches}`;
    document.getElementById('syncProgressPctText').textContent = '0%';
    document.getElementById('syncProgressBar').style.width = '0%';
    document.getElementById('syncProgressBar').className = 'h-full bg-emerald-600 rounded-full transition-all duration-300';
    document.getElementById('syncProgressMeta').textContent = `0 / ${totalRecords} records uploaded`;

    const iconWrap = document.getElementById('syncProgressIconWrap');
    iconWrap.className = 'w-10 h-10 rounded-xl bg-brand-50 text-brand-700 flex items-center justify-center shrink-0';
    iconWrap.innerHTML = `<svg class="w-5 h-5 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path></svg>`;

    const errBox = document.getElementById('syncProgressError');
    errBox.classList.add('hidden');
    errBox.textContent = '';

    document.getElementById('syncProgressActions').classList.add('hidden');
    modal.classList.remove('hidden');
  }

  function updateSyncProgressModal({ currentBatch, totalBatches, sentRecords, totalRecords, subtitle }) {
    const modal = document.getElementById('syncProgressModal');
    if (!modal) return;
    const pct = totalRecords > 0 ? Math.min(100, Math.round((sentRecords / totalRecords) * 100)) : 0;
    document.getElementById('syncProgressSubtitle').textContent =
      subtitle || `Uploading batch ${currentBatch} of ${totalBatches} to Google Sheets...`;
    document.getElementById('syncProgressStepText').textContent = `Batch ${currentBatch} of ${totalBatches}`;
    document.getElementById('syncProgressPctText').textContent = `${pct}%`;
    document.getElementById('syncProgressBar').style.width = `${pct}%`;
    document.getElementById('syncProgressMeta').textContent = `${sentRecords} / ${totalRecords} records uploaded`;
  }

  function finishSyncProgressModal({ ok, title, subtitle, sentRecords, totalRecords, errorMessage }) {
    const modal = document.getElementById('syncProgressModal');
    if (!modal) return;
    const pct = totalRecords > 0 ? Math.min(100, Math.round((sentRecords / totalRecords) * 100)) : ok ? 100 : 0;
    document.getElementById('syncProgressTitle').textContent = title;
    document.getElementById('syncProgressSubtitle').textContent = subtitle;
    document.getElementById('syncProgressPctText').textContent = `${pct}%`;
    document.getElementById('syncProgressBar').style.width = `${pct}%`;
    document.getElementById('syncProgressMeta').textContent = `${sentRecords} / ${totalRecords} records uploaded`;

    const iconWrap = document.getElementById('syncProgressIconWrap');
    if (ok) {
      iconWrap.className = 'w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0';
      iconWrap.innerHTML = ICONS.check;
      document.getElementById('syncProgressBar').className = 'h-full bg-emerald-600 rounded-full transition-all duration-300';
    } else {
      iconWrap.className = 'w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0';
      iconWrap.innerHTML = ICONS.warning;
      document.getElementById('syncProgressBar').className = 'h-full bg-rose-500 rounded-full transition-all duration-300';
      const errBox = document.getElementById('syncProgressError');
      errBox.textContent = errorMessage || 'Upload did not complete. Your local data is still safe — retry with "Push All Local Data to Sheet".';
      errBox.classList.remove('hidden');
    }

    document.getElementById('syncProgressActions').classList.remove('hidden');
  }

  function closeSyncProgressModal() {
    document.getElementById('syncProgressModal')?.classList.add('hidden');
  }

  async function syncFromGoogleSheets() {
    const syncUrl = getSyncUrl();
    if (!syncUrl) {
      showToast('No Sync URL set in Settings', 'info');
      return false;
    }
    if (!navigator.onLine) {
      showToast('Offline — showing saved local data', 'info');
      return false;
    }
    if (state.isSyncing) return false;

    state.isSyncing = true;
    setHeaderSyncUI(true);

    try {
      // GET without custom headers avoids CORS preflight on Google Apps Script Web Apps
      const response = await fetch(syncUrl, {
        method: 'GET',
        redirect: 'follow'
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
      }

      const rawText = await response.text();
      let data;
      try {
        data = JSON.parse(rawText);
      } catch {
        throw new Error('Sync URL did not return valid JSON');
      }

      if (
        !data ||
        typeof data !== 'object' ||
        (!Array.isArray(data.Students_Master) &&
          !Array.isArray(data.Participation_Log) &&
          !Array.isArray(data.Parent_Feedback_Reminders))
      ) {
        throw new Error('Unexpected response format from Sync URL');
      }

      const remoteStudents = Array.isArray(data.Students_Master)
        ? data.Students_Master.map(normalizeStudentRecord).filter((s) => s.Student_ID && s.Student_Name)
        : [];
      const remoteLogs = Array.isArray(data.Participation_Log)
        ? data.Participation_Log.map(normalizeLogRecord).filter(Boolean)
        : [];
      const remoteRems = Array.isArray(data.Parent_Feedback_Reminders)
        ? data.Parent_Feedback_Reminders.map(normalizeReminderRecord).filter(Boolean)
        : [];

      const remoteTotal = remoteStudents.length + remoteLogs.length + remoteRems.length;
      const localTotal = state.students.length + state.logs.length + state.reminders.length;

      // PROTECT LOCAL DATA: Never wipe LocalStorage if Google Sheet returns 0 rows while local data exists!
      if (remoteTotal === 0 && localTotal > 0) {
        openConfirmModal({
          title: 'Google Sheet is Empty',
          bodyHtml: `
            <p class="leading-relaxed">Google Sheet returned <strong>0 rows</strong>, while this device already has:</p>
            <ul class="mt-2 text-xs space-y-1 bg-slate-50 rounded-xl p-3 border border-slate-200">
              <li><strong>${state.students.length}</strong> student${state.students.length === 1 ? '' : 's'}</li>
              <li><strong>${state.logs.length}</strong> participation log${state.logs.length === 1 ? '' : 's'}</li>
              <li><strong>${state.reminders.length}</strong> reminder${state.reminders.length === 1 ? '' : 's'}</li>
            </ul>
            <p class="mt-2.5 text-xs text-slate-600 font-medium">Your local data was kept safe. Push local data to Sheet instead?</p>
          `,
          buttons: [
            {
              label: 'Keep Local Only',
              className: 'px-4 py-2.5 rounded-xl text-sm font-semibold border border-slate-200 text-slate-700 hover:bg-slate-50'
            },
            {
              label: 'Push Local Data to Sheet',
              className: 'px-4 py-2.5 rounded-xl text-sm font-semibold bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
              onClick: () => {
                pushAllLocalDataToSheet();
              }
            }
          ]
        });
        showToast('Sheet empty — local data preserved', 'info');
        return true;
      }

      // SAFE MERGE: Sheet records update matching IDs; local-only unsynced records are preserved!
      const studentMerge = Array.isArray(data.Students_Master)
        ? mergeTableRecords(state.students, remoteStudents, 'Student_ID')
        : { merged: state.students, localOnlyCount: 0 };
      const logMerge = Array.isArray(data.Participation_Log)
        ? mergeTableRecords(state.logs, remoteLogs, 'Log_ID')
        : { merged: state.logs, localOnlyCount: 0 };
      const remMerge = Array.isArray(data.Parent_Feedback_Reminders)
        ? mergeTableRecords(state.reminders, remoteRems, 'Note_ID')
        : { merged: state.reminders, localOnlyCount: 0 };

      state.students = studentMerge.merged;
      state.logs = logMerge.merged;
      state.reminders = remMerge.merged;
      saveAllData();

      const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      localStorage.setItem(STORAGE_KEYS.lastSynced, stamp);

      renderActiveTab();
      if (state.detailStudentId) {
        if (getStudentById(state.detailStudentId)) renderStudentDetail();
        else closeStudentDetail();
      }

      const localOnlyStudents = studentMerge.localOnlyCount;
      const syncMsg =
        localOnlyStudents > 0
          ? `Synced ${remoteStudents.length} students (kept ${localOnlyStudents} local-only)`
          : `Synced ${remoteStudents.length} student${remoteStudents.length === 1 ? '' : 's'}`;
      showToast(syncMsg);
      return true;
    } catch (err) {
      const msg = err?.message || 'Could not reach Google Sheets';
      showToast(`Sync failed: ${msg}`, 'error');
      return false;
    } finally {
      state.isSyncing = false;
      setHeaderSyncUI(false);
    }
  }

  async function pushSheetUpsert(sheetName, record) {
    const syncUrl = getSyncUrl();
    if (!syncUrl || !navigator.onLine || !record) return;

    const payload = {
      action: 'upsert',
      sheet: sheetName,
      record: serializeRecordForSheet(sheetName, record)
    };

    try {
      const response = await fetch(syncUrl, {
        method: 'POST',
        redirect: 'follow',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify(payload)
      });
      await assertAppsScriptResponseOk(response, `Upsert ${sheetName}`);
      const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      localStorage.setItem(STORAGE_KEYS.lastSynced, stamp);
    } catch (err) {
      console.warn('Google Sheets upsert failed:', sheetName, err);
      showToast(`Saved locally (sync pending: ${err?.message || 'network error'})`, 'info');
    }
  }

  async function sendBulkUpsertBatches(tables, { batchSize = 50, modalTitle = 'Uploading to Google Sheets…' } = {}) {
    const syncUrl = getSyncUrl();
    if (!syncUrl) {
      showToast('No Sync URL set in Settings — saved locally only', 'info');
      return { ok: false, sentRecords: 0, totalRecords: 0 };
    }

    const validTables = (Array.isArray(tables) ? tables : []).filter(
      (t) => t && Array.isArray(t.records) && t.records.length > 0
    );
    const size = Math.max(1, Number(batchSize) || 50);

    // Build flat sequential batch plan so progress bar covers every batch cleanly
    const batches = [];
    let totalRecords = 0;
    validTables.forEach(({ sheet, records }) => {
      totalRecords += records.length;
      for (let i = 0; i < records.length; i += size) {
        batches.push({
          sheet,
          records: records.slice(i, i + size).map((rec) => serializeRecordForSheet(sheet, rec))
        });
      }
    });

    if (batches.length === 0) {
      showToast('No local records to upload', 'info');
      return { ok: true, sentRecords: 0, totalRecords: 0 };
    }

    if (!navigator.onLine) {
      showToast('Offline — saved locally. Tap "Push All Local Data to Sheet" when online.', 'info');
      return { ok: false, sentRecords: 0, totalRecords };
    }

    const totalBatches = batches.length;
    let sentRecords = 0;

    state.isSyncing = true;
    setHeaderSyncUI(true);
    openSyncProgressModal({
      title: modalTitle,
      subtitle: `Uploading batch 1 of ${totalBatches} to Google Sheets...`,
      totalBatches,
      totalRecords
    });

    try {
      for (let i = 0; i < totalBatches; i++) {
        const batchNum = i + 1;
        const { sheet, records: chunk } = batches[i];

        updateSyncProgressModal({
          currentBatch: batchNum,
          totalBatches,
          sentRecords,
          totalRecords,
          subtitle: `Uploading batch ${batchNum} of ${totalBatches} to Google Sheets... (${sheet})`
        });

        const response = await fetch(syncUrl, {
          method: 'POST',
          redirect: 'follow',
          headers: {
            'Content-Type': 'text/plain;charset=utf-8'
          },
          body: JSON.stringify({
            action: 'bulk_upsert',
            sheet,
            records: chunk
          })
        });

        await assertAppsScriptResponseOk(response, `Batch ${batchNum} of ${totalBatches} (${sheet})`);
        sentRecords += chunk.length;

        updateSyncProgressModal({
          currentBatch: batchNum,
          totalBatches,
          sentRecords,
          totalRecords,
          subtitle:
            batchNum < totalBatches
              ? `Uploaded batch ${batchNum} of ${totalBatches}...`
              : `Finishing batch ${batchNum} of ${totalBatches}...`
        });
      }

      const stamp = new Date().toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
      localStorage.setItem(STORAGE_KEYS.lastSynced, stamp);
      if (state.tab === 'data') renderDataTab();

      finishSyncProgressModal({
        ok: true,
        title: 'Upload Complete',
        subtitle: `Successfully synced ${sentRecords} record${sentRecords === 1 ? '' : 's'} to Google Sheets.`,
        sentRecords,
        totalRecords
      });
      showToast(`Synced ${sentRecords} record${sentRecords === 1 ? '' : 's'} to Google Sheets`);
      return { ok: true, sentRecords, totalRecords };
    } catch (err) {
      const msg = err?.message || 'Network error';
      console.warn('Google Sheets bulk_upsert failed:', err);
      finishSyncProgressModal({
        ok: false,
        title: 'Upload Interrupted',
        subtitle: `${sentRecords} of ${totalRecords} records uploaded before error.`,
        sentRecords,
        totalRecords,
        errorMessage: `${msg}. Your local data is completely safe — tap "Push All Local Data to Sheet" to retry.`
      });
      showToast(`Cloud sync error (${sentRecords}/${totalRecords} sent)`, 'error');
      return { ok: false, sentRecords, totalRecords, error: msg };
    } finally {
      state.isSyncing = false;
      setHeaderSyncUI(false);
    }
  }

  async function pushSheetBulkUpsert(sheetName, records, { batchSize = 50 } = {}) {
    return sendBulkUpsertBatches([{ sheet: sheetName, records }], {
      batchSize,
      modalTitle: `Uploading ${sheetName}…`
    });
  }

  async function pushAllLocalDataToSheet() {
    const tables = [
      { sheet: 'Students_Master', records: state.students },
      { sheet: 'Participation_Log', records: state.logs },
      { sheet: 'Parent_Feedback_Reminders', records: state.reminders }
    ];
    return sendBulkUpsertBatches(tables, {
      batchSize: 50,
      modalTitle: 'Pushing All Local Data…'
    });
  }

  /* =========================================================
     SETTINGS MODAL (SYNC URL, GEMINI API KEY & MODEL)
  ========================================================= */
  function cleanGeminiApiKey(rawKey) {
    return String(rawKey || '').trim().replace(/[\r\n\s]+/g, '');
  }

  function buildGeminiEndpointUrl(model, apiKey) {
    const cleanKey = cleanGeminiApiKey(apiKey);
    const safeModel = String(model || DEFAULT_GEMINI_MODEL).trim() || DEFAULT_GEMINI_MODEL;
    return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(safeModel)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
  }

  function getGeminiApiKey() {
    return cleanGeminiApiKey(localStorage.getItem(STORAGE_KEYS.geminiApiKey));
  }

  function getGeminiModel() {
    const saved = (localStorage.getItem(STORAGE_KEYS.geminiModel) || '').trim();
    return GEMINI_MODELS.some((m) => m.id === saved) ? saved : DEFAULT_GEMINI_MODEL;
  }

  function getModelDisplayLabel(modelId) {
    const found = GEMINI_MODELS.find((m) => m.id === modelId);
    return found ? found.label : modelId;
  }

  function updateSettingsStatusPreview(keyVal) {
    const statusText = document.getElementById('settingsKeyStatusText');
    const statusDot = document.getElementById('settingsKeyStatusDot');
    const clearBtn = document.getElementById('clearApiKeyBtn');
    const hasKey = Boolean(cleanGeminiApiKey(keyVal));
    if (!statusText || !statusDot) return;

    if (hasKey) {
      statusText.textContent = 'API Key Configured';
      statusDot.textContent = 'Ready';
      statusDot.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200';
      if (clearBtn) clearBtn.classList.remove('hidden');
    } else {
      statusText.textContent = 'Not Configured';
      statusDot.textContent = 'Optional';
      statusDot.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200';
      if (clearBtn) clearBtn.classList.add('hidden');
    }
  }

  function setSettingsTestBanner(type, message) {
    const box = document.getElementById('settingsTestResult');
    if (!box) return;
    if (!message) {
      box.className = 'hidden rounded-xl border px-3 py-2.5 text-xs leading-relaxed break-words';
      box.textContent = '';
      return;
    }
    const palette =
      type === 'success'
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
        : type === 'error'
        ? 'bg-rose-50 border-rose-200 text-rose-800'
        : 'bg-slate-50 border-slate-200 text-slate-700';
    box.className = `rounded-xl border px-3 py-2.5 text-xs leading-relaxed break-words ${palette}`;
    box.textContent = message;
  }

  function openSettingsModal() {
    const syncInput = document.getElementById('settingsSyncUrl');
    const keyInput = document.getElementById('settingsApiKey');
    const modelSelect = document.getElementById('settingsModelSelect');
    const currentKey = getGeminiApiKey();

    if (syncInput) syncInput.value = getSyncUrl();
    keyInput.value = currentKey;
    keyInput.type = 'password';
    document.getElementById('eyeIconShow').classList.remove('hidden');
    document.getElementById('eyeIconHide').classList.add('hidden');
    modelSelect.value = getGeminiModel();
    updateSettingsStatusPreview(currentKey);
    setSettingsTestBanner('', '');

    document.getElementById('settingsModal').classList.remove('hidden');
  }

  function closeSettingsModal() {
    document.getElementById('settingsModal').classList.add('hidden');
  }

  function handleSettingsSubmit(e) {
    e.preventDefault();
    const syncInput = document.getElementById('settingsSyncUrl');
    const syncVal = syncInput ? syncInput.value.trim() : DEFAULT_SYNC_URL;
    const keyVal = cleanGeminiApiKey(document.getElementById('settingsApiKey').value);
    const modelVal = document.getElementById('settingsModelSelect').value || DEFAULT_GEMINI_MODEL;

    localStorage.setItem(STORAGE_KEYS.syncUrl, syncVal);
    if (keyVal) localStorage.setItem(STORAGE_KEYS.geminiApiKey, keyVal);
    else localStorage.removeItem(STORAGE_KEYS.geminiApiKey);
    localStorage.setItem(STORAGE_KEYS.geminiModel, modelVal);

    closeSettingsModal();
    showToast('Settings saved locally');
    if (state.tab === 'ai') renderAiEntryTab();
    if (state.tab === 'data') renderDataTab();
  }

  function extractTextFromGenerateContentResponse(data) {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    return parts
      .filter((p) => p && typeof p.text === 'string' && !p.thought)
      .map((p) => p.text)
      .join('')
      .trim();
  }

  async function testGeminiConnection() {
    const btn = document.getElementById('testGeminiConnBtn');
    const label = document.getElementById('testGeminiConnLabel');
    const inputVal = document.getElementById('settingsApiKey').value;
    const cleanKey = cleanGeminiApiKey(inputVal || getGeminiApiKey());
    const model = document.getElementById('settingsModelSelect').value || DEFAULT_GEMINI_MODEL;

    if (!cleanKey) {
      setSettingsTestBanner('error', 'Please paste a Gemini API Key first before testing.');
      return;
    }
    if (!navigator.onLine) {
      setSettingsTestBanner('error', 'Browser reports offline (navigator.onLine = false). Check your internet connection.');
      return;
    }

    btn.disabled = true;
    btn.classList.add('opacity-70');
    label.textContent = 'Testing connection…';
    setSettingsTestBanner('info', `Sending "Reply OK" to ${model}…`);

    let httpStatus = null;
    try {
      const url = buildGeminiEndpointUrl(model, cleanKey);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          contents: [
            {
              parts: [{ text: 'Reply OK' }]
            }
          ]
        })
      });
      httpStatus = response.status;
      const body = await response.json().catch(() => ({}));

      if (!response.ok) {
        const apiMsg = body?.error?.message || body?.error?.status || response.statusText || 'Request rejected';
        setSettingsTestBanner('error', `Failed (HTTP ${httpStatus}): ${apiMsg}`);
        return;
      }

      const reply = extractTextFromGenerateContentResponse(body) || 'OK';
      setSettingsTestBanner('success', `Connected (HTTP ${httpStatus}) · ${model} replied: "${reply.slice(0, 60)}"`);
    } catch (err) {
      const errName = err?.name || 'Error';
      const errMsg = err?.message || 'Unknown network error';
      const statusNote = httpStatus !== null ? `HTTP ${httpStatus}` : 'No HTTP response';
      setSettingsTestBanner('error', `${errName}: ${errMsg} (${statusNote})`);
    } finally {
      btn.disabled = false;
      btn.classList.remove('opacity-70');
      label.textContent = 'Test Connection';
    }
  }

  /* =========================================================
     AI ENTRY TAB (GEMINI STRUCTURED OUTPUT + MANUAL JSON)
  ========================================================= */
  const AI_EXAMPLE_NOTE =
    'Class 7E Manya did anchoring today, good confidence. Parents want her in Republic Day event, remind me on 2027-01-10';

  function buildAiJsonSchema() {
    return {
      type: 'OBJECT',
      properties: {
        summary: {
          type: 'STRING',
          description: 'Brief 1-sentence summary of what was extracted.'
        },
        students: {
          type: 'ARRAY',
          description: 'Each student referenced in the note. Match existing Students_Master whenever possible; otherwise propose a new student.',
          items: {
            type: 'OBJECT',
            properties: {
              temp_id: { type: 'STRING', description: 'Short reference ID like S1, S2 used to link logs and reminders.' },
              match_status: { type: 'STRING', enum: ['existing', 'new'] },
              existing_student_id: { type: 'STRING', description: 'Exact Student_ID from Students_Master if match_status is existing, otherwise empty string.' },
              Student_Name: { type: 'STRING' },
              School: { type: 'STRING', enum: SCHOOLS },
              Class_Sec: { type: 'STRING' },
              Roll_No: { type: 'STRING' },
              Father_Name: { type: 'STRING' },
              Admission_Type: { type: 'STRING', enum: ADMISSION_TYPES },
              Grade: { type: 'STRING', enum: GRADES },
              Parent_Phone: { type: 'STRING' },
              Talent_Tags: {
                type: 'ARRAY',
                items: { type: 'STRING', enum: TALENT_TAGS }
              }
            },
            required: ['temp_id', 'match_status', 'Student_Name', 'School', 'Class_Sec', 'Grade', 'Talent_Tags']
          }
        },
        participation_logs: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              student_ref: { type: 'STRING', description: 'Matches temp_id in students array.' },
              Date: { type: 'STRING', description: 'YYYY-MM-DD' },
              Event_or_Activity: { type: 'STRING', enum: EVENTS },
              Pillar_Role: { type: 'STRING', enum: PILLAR_ROLES },
              Remarks: { type: 'STRING' }
            },
            required: ['student_ref', 'Date', 'Event_or_Activity', 'Pillar_Role', 'Remarks']
          }
        },
        reminders: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              student_ref: { type: 'STRING', description: 'Matches temp_id in students array.' },
              Date_Logged: { type: 'STRING', description: 'YYYY-MM-DD' },
              Feedback_Expectation: { type: 'STRING' },
              Action_Needed: { type: 'STRING' },
              Reminder_Date: { type: 'STRING', description: 'YYYY-MM-DD' },
              Status: { type: 'STRING', enum: ['Pending'] }
            },
            required: ['student_ref', 'Date_Logged', 'Feedback_Expectation', 'Action_Needed', 'Reminder_Date', 'Status']
          }
        }
      },
      required: ['summary', 'students', 'participation_logs', 'reminders']
    };
  }

  function buildAiSystemPrompt() {
    return [
      'You are an assistant for a school teacher in India. You parse messy English or Hinglish classroom notes into structured JSON records.',
      `Today's date is ${todayISO()}. Convert relative dates like "today", "tomorrow", "kal", or "next week" into YYYY-MM-DD based on today's date.`,
      'Always match against the provided existing Students_Master list first (check Student_Name, Class_Sec, Father_Name, fuzzy spelling variations like Aarav/Arav, Rohan/Rohan Malik).',
      'If a matching student exists, set match_status="existing" and existing_student_id to their exact Student_ID.',
      'If no existing student matches, set match_status="new", existing_student_id="", and fill all known details (default School to "LHPS Bhiwani", Admission_Type to "Old", Grade to "B" if unspecified).',
      'Extract participation activities into participation_logs and parent feedback/requests/follow-ups into reminders with Status="Pending".',
      `Infer relevant Talent_Tags (${TALENT_TAGS.join(', ')}) mentioned in the note.`,
      `Use only allowed enum values: School=${JSON.stringify(SCHOOLS)}, Event_or_Activity=${JSON.stringify(EVENTS)}, Pillar_Role=${JSON.stringify(PILLAR_ROLES)}, Talent_Tags=${JSON.stringify(TALENT_TAGS)}, Grade=${JSON.stringify(GRADES)}, Admission_Type=${JSON.stringify(ADMISSION_TYPES)}.`,
      'Return clean JSON matching the requested schema.'
    ].join('\n');
  }

  function buildCompactRoster() {
    return state.students.map((s) => ({
      Student_ID: s.Student_ID,
      Student_Name: s.Student_Name,
      School: s.School,
      Class_Sec: s.Class_Sec,
      Roll_No: s.Roll_No,
      Father_Name: s.Father_Name
    }));
  }

  function buildAiUserPrompt(rawNote) {
    return JSON.stringify(
      {
        today: todayISO(),
        existing_students: buildCompactRoster(),
        teacher_note: rawNote
      },
      null,
      2
    );
  }

  function stripCodeFences(text) {
    const trimmed = String(text || '').trim();
    const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
    return fenceMatch ? fenceMatch[1].trim() : trimmed;
  }

  function extractJsonFromGenerateContentResponse(data) {
    const rawText = extractTextFromGenerateContentResponse(data);
    if (!rawText) {
      throw new Error('Gemini returned an empty response. Please try again.');
    }
    return JSON.parse(stripCodeFences(rawText));
  }

  async function callGeminiApi(rawNote) {
    const cleanKey = cleanGeminiApiKey(getGeminiApiKey());
    if (!cleanKey) {
      state.aiError = 'Please add your Gemini API Key in Settings first — or use "Paste JSON Manually" below.';
      renderAiEntryTab();
      return;
    }
    if (!navigator.onLine) {
      state.aiError = 'You appear to be offline. Connect to the internet to use Gemini, or use "Paste JSON Manually" below.';
      renderAiEntryTab();
      return;
    }

    state.aiLoading = true;
    state.aiError = '';
    state.aiLastSaved = null;
    renderAiEntryTab();

    const model = getGeminiModel();
    let httpStatus = null;
    try {
      const url = buildGeminiEndpointUrl(model, cleanKey);
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          system_instruction: {
            parts: [{ text: buildAiSystemPrompt() }]
          },
          contents: [
            {
              role: 'user',
              parts: [{ text: buildAiUserPrompt(rawNote) }]
            }
          ],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: buildAiJsonSchema()
          }
        })
      });
      httpStatus = response.status;

      const body = await response.json().catch(() => ({}));
      if (!response.ok) {
        const msg = body?.error?.message || body?.error?.status || response.statusText || 'Request rejected';
        throw new Error(`HTTP ${httpStatus}: ${msg}`);
      }

      const parsed = extractJsonFromGenerateContentResponse(body);
      state.aiPreview = normalizeAiPayload(parsed);
      state.aiError = '';
      showToast('Note parsed — review & confirm below');
    } catch (err) {
      const errName = err?.name || 'Error';
      const errMsg = err?.message || 'Could not process note with Gemini.';
      const statusSuffix = httpStatus !== null && !errMsg.includes(`HTTP ${httpStatus}`) ? ` (HTTP ${httpStatus})` : httpStatus === null ? ' (No HTTP response)' : '';
      state.aiError = `${errName}: ${errMsg}${statusSuffix}`;
    } finally {
      state.aiLoading = false;
      renderAiEntryTab();
    }
  }

  function findFuzzyStudent(name, classSec = '') {
    const n = String(name || '').trim().toLowerCase();
    const c = String(classSec || '').trim().toLowerCase().replace(/\s+/g, '');
    if (!n) return null;

    // Exact name + class
    if (c) {
      const both = state.students.find(
        (s) => s.Student_Name.toLowerCase() === n && s.Class_Sec.toLowerCase().replace(/\s+/g, '') === c
      );
      if (both) return both;
    }
    // First-name + class match (handles "Class 7E Ananya")
    if (c) {
      const firstAndClass = state.students.find(
        (s) =>
          s.Class_Sec.toLowerCase().replace(/\s+/g, '') === c &&
          s.Student_Name.toLowerCase().split(/\s+/)[0] === n.split(/\s+/)[0]
      );
      if (firstAndClass) return firstAndClass;
    }
    // Exact full name
    return state.students.find((s) => s.Student_Name.toLowerCase() === n) || null;
  }

  function normalizeAiPayload(raw) {
    if (!raw || typeof raw !== 'object') {
      throw new Error('JSON must be an object.');
    }

    // Support both canonical AI schema and friendly alternate table/singular shapes
    const rawStudents = Array.isArray(raw.students)
      ? raw.students
      : Array.isArray(raw.Students_Master)
      ? raw.Students_Master
      : raw.student
      ? [raw.student]
      : [];

    const rawLogs = Array.isArray(raw.participation_logs)
      ? raw.participation_logs
      : Array.isArray(raw.Participation_Log)
      ? raw.Participation_Log
      : raw.participation_log
      ? [raw.participation_log]
      : [];

    const rawRems = Array.isArray(raw.reminders)
      ? raw.reminders
      : Array.isArray(raw.Parent_Feedback_Reminders)
      ? raw.Parent_Feedback_Reminders
      : raw.reminder
      ? [raw.reminder]
      : [];

    const students = rawStudents.map((st, idx) => {
      const tempId = String(st.temp_id || st.Student_ID || `S${idx + 1}`).trim();
      let existingId = st.existing_student_id || (st.match_status === 'existing' ? st.Student_ID : '') || '';
      let matched = existingId ? getStudentById(existingId) : null;
      if (!matched && st.Student_ID) {
        matched = getStudentById(String(st.Student_ID).trim());
      }
      if (!matched && st.match_status !== 'new') {
        matched = findFuzzyStudent(st.Student_Name, st.Class_Sec);
      }

      const school = SCHOOLS.includes(st.School) ? st.School : matched?.School || SCHOOLS[0];
      const grade = GRADES.includes(st.Grade) ? st.Grade : normalizeGrade(st.Grade || matched?.Grade || 'B');
      const admissionType = ADMISSION_TYPES.includes(st.Admission_Type) ? st.Admission_Type : matched?.Admission_Type || 'Old';
      const tags = normalizeTalentTags(st.Talent_Tags).filter((t) => TALENT_TAGS.includes(t));

      return {
        temp_id: tempId,
        match_status: matched ? 'existing' : 'new',
        existing_student_id: matched ? matched.Student_ID : '',
        Student_Name: String(st.Student_Name || matched?.Student_Name || '').trim(),
        School: school,
        Class_Sec: String(st.Class_Sec || matched?.Class_Sec || '').trim(),
        Roll_No: String(st.Roll_No || matched?.Roll_No || '').trim(),
        Father_Name: String(st.Father_Name || matched?.Father_Name || '').trim(),
        Admission_Type: admissionType,
        Grade: grade,
        Parent_Phone: String(st.Parent_Phone || matched?.Parent_Phone || '').trim(),
        Talent_Tags: tags
      };
    });

    // If logs/reminders reference a Student_ID not yet in students[], create a linked student slot
    const ensureRef = (ref) => {
      if (!ref) return students[0]?.temp_id || '';
      const existingSlot = students.find((s) => s.temp_id === ref || s.existing_student_id === ref);
      if (existingSlot) return existingSlot.temp_id;
      const fromDb = getStudentById(ref);
      if (fromDb) {
        students.push({
          temp_id: fromDb.Student_ID,
          match_status: 'existing',
          existing_student_id: fromDb.Student_ID,
          Student_Name: fromDb.Student_Name,
          School: fromDb.School,
          Class_Sec: fromDb.Class_Sec,
          Roll_No: fromDb.Roll_No,
          Father_Name: fromDb.Father_Name,
          Admission_Type: fromDb.Admission_Type,
          Grade: fromDb.Grade,
          Parent_Phone: fromDb.Parent_Phone,
          Talent_Tags: [...(fromDb.Talent_Tags || [])]
        });
        return fromDb.Student_ID;
      }
      return students[0]?.temp_id || ref;
    };

    const logs = rawLogs.map((l) => ({
      student_ref: ensureRef(l.student_ref || l.Student_ID),
      Date: /^\d{4}-\d{2}-\d{2}$/.test(String(l.Date || '')) ? l.Date : todayISO(),
      Event_or_Activity: EVENTS.includes(l.Event_or_Activity) ? l.Event_or_Activity : 'Special Event',
      Pillar_Role: PILLAR_ROLES.includes(l.Pillar_Role) ? l.Pillar_Role : 'Performance',
      Remarks: String(l.Remarks || '').trim()
    }));

    const reminders = rawRems.map((r) => ({
      student_ref: ensureRef(r.student_ref || r.Student_ID),
      Date_Logged: /^\d{4}-\d{2}-\d{2}$/.test(String(r.Date_Logged || '')) ? r.Date_Logged : todayISO(),
      Feedback_Expectation: String(r.Feedback_Expectation || '').trim(),
      Action_Needed: String(r.Action_Needed || '').trim(),
      Reminder_Date: /^\d{4}-\d{2}-\d{2}$/.test(String(r.Reminder_Date || '')) ? r.Reminder_Date : todayISO(),
      Status: r.Status === 'Done' ? 'Done' : 'Pending'
    }));

    if (students.length === 0 && logs.length === 0 && reminders.length === 0) {
      throw new Error('No students, participation logs, or reminders found in JSON.');
    }

    return {
      summary: String(raw.summary || `Extracted ${students.length} student(s), ${logs.length} log(s), and ${reminders.length} reminder(s).`),
      students,
      participation_logs: logs,
      reminders
    };
  }

  function buildSampleManualJson() {
    return JSON.stringify(
      {
        summary: 'Manya (Class 7E) did confident anchoring; parent requested Republic Day participation follow-up.',
        students: [
          {
            temp_id: 'S1',
            match_status: 'new',
            existing_student_id: null,
            Student_Name: 'Manya',
            School: 'LHPS Bhiwani',
            Class_Sec: '7E',
            Roll_No: '',
            Father_Name: '',
            Admission_Type: 'Old',
            Grade: 'A',
            Parent_Phone: '',
            Talent_Tags: ['Anchoring', 'Confidence']
          }
        ],
        participation_logs: [
          {
            student_ref: 'S1',
            Date: todayISO(),
            Event_or_Activity: 'Anchoring',
            Pillar_Role: 'Performance',
            Remarks: 'Did anchoring today with good confidence.'
          }
        ],
        reminders: [
          {
            student_ref: 'S1',
            Date_Logged: todayISO(),
            Feedback_Expectation: 'Parents want her in Republic Day event.',
            Action_Needed: 'Confirm Manya for Republic Day event preparation.',
            Reminder_Date: '2027-01-10',
            Status: 'Pending'
          }
        ]
      },
      null,
      2
    );
  }

  function copyPromptForExternalAi() {
    const note = state.aiRawNote.trim() || AI_EXAMPLE_NOTE;
    const prompt = `${buildAiSystemPrompt()}\n\nInput:\n${buildAiUserPrompt(note)}\n\nOutput ONLY valid JSON matching:\n${buildSampleManualJson()}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(prompt)
        .then(() => showToast('AI prompt copied — paste into Gemini/ChatGPT'))
        .catch(() => showToast('Could not copy automatically', 'error'));
    } else {
      showToast('Clipboard not supported on this browser', 'error');
    }
  }

  function toggleVoiceDictation() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast('Voice dictation not supported in this browser', 'error');
      return;
    }

    if (state.aiListening && state.speechRecognition) {
      state.speechRecognition.stop();
      return;
    }

    const recognition = new SpeechRec();
    recognition.lang = 'en-IN';
    recognition.interimResults = false;
    recognition.continuous = false;
    state.speechRecognition = recognition;
    state.aiListening = true;
    renderAiEntryTab();

    recognition.onresult = (event) => {
      const transcript = Array.from(event.results)
        .map((res) => res[0]?.transcript || '')
        .join(' ')
        .trim();
      if (transcript) {
        state.aiRawNote = state.aiRawNote ? `${state.aiRawNote.trim()} ${transcript}` : transcript;
        showToast('Voice note captured');
      }
    };
    recognition.onerror = () => {
      showToast('Voice dictation stopped or denied', 'error');
    };
    recognition.onend = () => {
      state.aiListening = false;
      state.speechRecognition = null;
      if (state.tab === 'ai') renderAiEntryTab();
    };

    try {
      recognition.start();
    } catch {
      state.aiListening = false;
      state.speechRecognition = null;
      renderAiEntryTab();
    }
  }

  function saveAiPreviewToStore() {
    const p = state.aiPreview;
    if (!p) return;

    // Validate new student names
    const missingName = p.students.find((s) => s.match_status === 'new' && !s.Student_Name.trim());
    if (missingName) {
      showToast('Please enter a name for the proposed new student', 'error');
      return;
    }

    const resolvedIdMap = {};
    const tempStudentPool = [...state.students];
    let addedStudents = 0;
    let firstStudentId = null;
    let firstStudentName = '';
    const studentsToSync = [];
    const logsToSync = [];
    const remsToSync = [];

    p.students.forEach((slot) => {
      if (slot.match_status === 'existing' && slot.existing_student_id) {
        const existing = getStudentById(slot.existing_student_id);
        if (existing) {
          resolvedIdMap[slot.temp_id] = existing.Student_ID;
          // Merge any newly extracted talent tags gently without removing existing ones
          if (Array.isArray(slot.Talent_Tags) && slot.Talent_Tags.length > 0) {
            const beforeLen = (existing.Talent_Tags || []).length;
            existing.Talent_Tags = [...new Set([...(existing.Talent_Tags || []), ...slot.Talent_Tags])];
            if (existing.Talent_Tags.length !== beforeLen) {
              studentsToSync.push(existing);
            }
          }
          if (!firstStudentId) {
            firstStudentId = existing.Student_ID;
            firstStudentName = existing.Student_Name;
          }
          return;
        }
      }

      // Create new Students_Master row
      const school = SCHOOLS.includes(slot.School) ? slot.School : SCHOOLS[0];
      const classSec = slot.Class_Sec.trim() || 'GEN';
      const newId = generateStudentId(school, classSec, tempStudentPool);
      const grade = GRADES.includes(slot.Grade) ? slot.Grade : 'B';
      const newRecord = {
        Student_ID: newId,
        School: school,
        Class_Sec: classSec,
        Roll_No: slot.Roll_No.trim() || '—',
        Student_Name: slot.Student_Name.trim(),
        Father_Name: slot.Father_Name.trim() || '—',
        Admission_Type: ADMISSION_TYPES.includes(slot.Admission_Type) ? slot.Admission_Type : 'Old',
        Grade: grade,
        Category_Status: computeCategoryStatus(grade),
        Parent_Phone: slot.Parent_Phone.trim(),
        Talent_Tags: normalizeTalentTags(slot.Talent_Tags)
      };
      state.students.push(newRecord);
      tempStudentPool.push(newRecord);
      studentsToSync.push(newRecord);
      resolvedIdMap[slot.temp_id] = newId;
      addedStudents++;
      if (!firstStudentId) {
        firstStudentId = newId;
        firstStudentName = newRecord.Student_Name;
      }
    });

    let addedLogs = 0;
    p.participation_logs.forEach((log) => {
      const sid = resolvedIdMap[log.student_ref] || firstStudentId;
      if (!sid) return;
      const newLog = {
        Log_ID: generateSeqId('LOG', state.logs, 'Log_ID'),
        Student_ID: sid,
        Date: log.Date || todayISO(),
        Event_or_Activity: EVENTS.includes(log.Event_or_Activity) ? log.Event_or_Activity : 'Special Event',
        Pillar_Role: PILLAR_ROLES.includes(log.Pillar_Role) ? log.Pillar_Role : 'Performance',
        Remarks: log.Remarks.trim()
      };
      state.logs.push(newLog);
      logsToSync.push(newLog);
      addedLogs++;
    });

    let addedRems = 0;
    p.reminders.forEach((rem) => {
      const sid = resolvedIdMap[rem.student_ref] || firstStudentId;
      if (!sid) return;
      const newRem = {
        Note_ID: generateSeqId('NOTE', state.reminders, 'Note_ID'),
        Student_ID: sid,
        Date_Logged: rem.Date_Logged || todayISO(),
        Feedback_Expectation: rem.Feedback_Expectation.trim(),
        Action_Needed: rem.Action_Needed.trim(),
        Reminder_Date: rem.Reminder_Date || todayISO(),
        Status: 'Pending'
      };
      state.reminders.push(newRem);
      remsToSync.push(newRem);
      addedRems++;
    });

    saveAllData();
    studentsToSync.forEach((st) => pushSheetUpsert('Students_Master', st));
    logsToSync.forEach((lg) => pushSheetUpsert('Participation_Log', lg));
    remsToSync.forEach((rm) => pushSheetUpsert('Parent_Feedback_Reminders', rm));

    const parts = [];
    if (addedStudents) parts.push(`${addedStudents} new student${addedStudents === 1 ? '' : 's'}`);
    if (addedLogs) parts.push(`${addedLogs} log${addedLogs === 1 ? '' : 's'}`);
    if (addedRems) parts.push(`${addedRems} reminder${addedRems === 1 ? '' : 's'}`);
    const summaryText = parts.length > 0 ? `Saved ${parts.join(', ')}` : 'Records saved';

    state.aiLastSaved = {
      summary: summaryText,
      studentId: firstStudentId,
      studentName: firstStudentName,
      hasReminders: addedRems > 0
    };
    state.aiPreview = null;
    state.aiRawNote = '';
    state.aiManualJson = '';
    state.aiError = '';

    showToast(summaryText);
    updateReminderBadge();
    renderAiEntryTab();
  }

  function renderAiPreviewCard() {
    const p = state.aiPreview;
    if (!p) return '';

    const tempStudentPool = [...state.students];
    const studentNameByRef = (ref) => {
      const slot = p.students.find((s) => s.temp_id === ref);
      if (!slot) return ref || 'Student';
      if (slot.match_status === 'existing' && slot.existing_student_id) {
        const db = getStudentById(slot.existing_student_id);
        return db ? db.Student_Name : slot.Student_Name;
      }
      return slot.Student_Name || 'New Student';
    };

    const newCount = p.students.filter((s) => s.match_status === 'new').length;
    const matchCount = p.students.length - newCount;

    return `
      <div id="aiPreviewCard" class="rounded-2xl bg-white border-2 border-brand-200 shadow-soft overflow-hidden mb-4">
        <div class="px-4 py-3 bg-brand-50 border-b border-brand-100">
          <div class="flex items-start justify-between gap-2">
            <div>
              <h3 class="text-sm font-bold text-brand-900 flex items-center gap-1.5">${ICONS.sparkle} Preview Parsed Data</h3>
              <p class="text-xs text-brand-800/90 mt-0.5 leading-snug">${escapeHtml(p.summary)}</p>
            </div>
          </div>
          <div class="mt-2.5 flex flex-wrap gap-1.5">
            ${matchCount > 0 ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">${matchCount} Existing Match</span>` : ''}
            ${newCount > 0 ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">${newCount} New Student</span>` : ''}
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-brand-700 border border-brand-200">${p.participation_logs.length} Log${p.participation_logs.length === 1 ? '' : 's'}</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white text-slate-700 border border-slate-200">${p.reminders.length} Reminder${p.reminders.length === 1 ? '' : 's'}</span>
          </div>
        </div>

        <div class="p-4 space-y-4">
          <!-- Students Matching / Proposed Section -->
          ${
            p.students.length > 0
              ? `
            <div class="space-y-2.5">
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Student Match</h4>
              ${p.students
                .map((slot, idx) => {
                  const isExisting = slot.match_status === 'existing' && slot.existing_student_id;
                  const existingObj = isExisting ? getStudentById(slot.existing_student_id) : null;
                  let previewId = '';
                  if (!isExisting) {
                    previewId = generateStudentId(slot.School, slot.Class_Sec, tempStudentPool);
                    tempStudentPool.push({ Student_ID: previewId });
                  }
                  const previewCat = computeCategoryStatus(slot.Grade);

                  return `
                  <div class="rounded-xl border ${isExisting ? 'border-emerald-200 bg-emerald-50/40' : 'border-amber-200 bg-amber-50/40'} p-3 space-y-2.5">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${isExisting ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
                        ${isExisting ? 'Matched Existing Student' : `New Student Proposed · ${escapeHtml(previewId)}`}
                      </span>
                      <select data-ai-student-link="${idx}" class="text-[11px] font-semibold bg-white border border-slate-200 rounded-lg px-2 py-1 text-slate-700 focus:outline-none focus:border-brand-500 max-w-full">
                        <option value="__new__" ${!isExisting ? 'selected' : ''}>+ Create New Student</option>
                        ${state.students
                          .map(
                            (st) =>
                              `<option value="${escapeHtml(st.Student_ID)}" ${slot.existing_student_id === st.Student_ID && isExisting ? 'selected' : ''}>Match: ${escapeHtml(st.Student_Name)} (${escapeHtml(st.Class_Sec)})</option>`
                          )
                          .join('')}
                      </select>
                    </div>

                    ${
                      isExisting && existingObj
                        ? `<div class="text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span class="font-bold text-slate-900">${escapeHtml(existingObj.Student_Name)}</span>
                              <span class="text-slate-500"> · ${escapeHtml(existingObj.School)} · ${escapeHtml(existingObj.Class_Sec)} · Roll ${escapeHtml(existingObj.Roll_No)}</span>
                            </div>
                            ${categoryBadgeHtml(existingObj.Category_Status)}
                          </div>`
                        : `
                        <div class="grid grid-cols-2 gap-2 text-xs">
                          <div class="col-span-2 sm:col-span-1">
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Student Name</label>
                            <input data-ai-st-field="Student_Name" data-ai-st-idx="${idx}" type="text" value="${escapeHtml(slot.Student_Name)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900" />
                          </div>
                          <div class="col-span-2 sm:col-span-1">
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">School</label>
                            <select data-ai-st-field="School" data-ai-st-idx="${idx}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900">
                              ${SCHOOLS.map((sc) => `<option value="${escapeHtml(sc)}" ${slot.School === sc ? 'selected' : ''}>${escapeHtml(sc)}</option>`).join('')}
                            </select>
                          </div>
                          <div>
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Class / Sec</label>
                            <input data-ai-st-field="Class_Sec" data-ai-st-idx="${idx}" type="text" value="${escapeHtml(slot.Class_Sec)}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900" />
                          </div>
                          <div>
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Grade (${escapeHtml(previewCat)})</label>
                            <select data-ai-st-field="Grade" data-ai-st-idx="${idx}" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-900">
                              ${GRADES.map((g) => `<option value="${escapeHtml(g)}" ${slot.Grade === g ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
                            </select>
                          </div>
                          <div>
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Father Name (optional)</label>
                            <input data-ai-st-field="Father_Name" data-ai-st-idx="${idx}" type="text" value="${escapeHtml(slot.Father_Name)}" placeholder="Add later if unknown" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900" />
                          </div>
                          <div>
                            <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Parent Phone (optional)</label>
                            <input data-ai-st-field="Parent_Phone" data-ai-st-idx="${idx}" type="tel" value="${escapeHtml(slot.Parent_Phone)}" placeholder="10-digit mobile" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 tabular-nums" />
                          </div>
                        </div>
                        <div class="flex flex-wrap gap-1 pt-1">
                          ${TALENT_TAGS.map((tag) => {
                            const active = (slot.Talent_Tags || []).includes(tag);
                            return `<button type="button" data-ai-st-tag="${escapeHtml(tag)}" data-ai-st-idx="${idx}" class="px-2 py-0.5 rounded-full text-[10px] font-semibold border ${active ? 'bg-brand-600 text-white border-brand-600' : 'bg-white text-slate-600 border-slate-200'}">${escapeHtml(tag)}</button>`;
                          }).join('')}
                        </div>`
                    }
                  </div>`;
                })
                .join('')}
            </div>`
              : ''
          }

          <!-- Participation Logs Preview -->
          ${
            p.participation_logs.length > 0
              ? `
            <div class="space-y-2">
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Participation_Log Entries</h4>
              ${p.participation_logs
                .map(
                  (log, idx) => `
                <div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold text-brand-700">${escapeHtml(studentNameByRef(log.student_ref))}</span>
                    <button type="button" data-ai-remove-log="${idx}" class="text-slate-400 hover:text-rose-600 p-0.5" aria-label="Remove log entry">${ICONS.trash}</button>
                  </div>
                  <div class="grid grid-cols-3 gap-2">
                    <input data-ai-log-field="Date" data-ai-log-idx="${idx}" type="date" value="${escapeHtml(log.Date)}" class="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]" />
                    <select data-ai-log-field="Event_or_Activity" data-ai-log-idx="${idx}" class="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]">
                      ${EVENTS.map((ev) => `<option value="${escapeHtml(ev)}" ${log.Event_or_Activity === ev ? 'selected' : ''}>${escapeHtml(ev)}</option>`).join('')}
                    </select>
                    <select data-ai-log-field="Pillar_Role" data-ai-log-idx="${idx}" class="px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]">
                      ${PILLAR_ROLES.map((pr) => `<option value="${escapeHtml(pr)}" ${log.Pillar_Role === pr ? 'selected' : ''}>${escapeHtml(pr)}</option>`).join('')}
                    </select>
                  </div>
                  <textarea data-ai-log-field="Remarks" data-ai-log-idx="${idx}" rows="2" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800">${escapeHtml(log.Remarks)}</textarea>
                </div>`
                )
                .join('')}
            </div>`
              : ''
          }

          <!-- Reminders Preview -->
          ${
            p.reminders.length > 0
              ? `
            <div class="space-y-2">
              <h4 class="text-[11px] font-bold uppercase tracking-wider text-slate-500">Parent_Feedback_Reminders Entries</h4>
              ${p.reminders
                .map(
                  (rem, idx) => `
                <div class="rounded-xl border border-amber-200/80 bg-amber-50/40 p-3 space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-[11px] font-bold text-amber-800">${escapeHtml(studentNameByRef(rem.student_ref))} · Pending</span>
                    <button type="button" data-ai-remove-rem="${idx}" class="text-slate-400 hover:text-rose-600 p-0.5" aria-label="Remove reminder entry">${ICONS.trash}</button>
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Feedback / Expectation</label>
                    <textarea data-ai-rem-field="Feedback_Expectation" data-ai-rem-idx="${idx}" rows="2" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800">${escapeHtml(rem.Feedback_Expectation)}</textarea>
                  </div>
                  <div>
                    <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Action Needed</label>
                    <textarea data-ai-rem-field="Action_Needed" data-ai-rem-idx="${idx}" rows="2" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-800">${escapeHtml(rem.Action_Needed)}</textarea>
                  </div>
                  <div class="grid grid-cols-2 gap-2">
                    <div>
                      <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Date Logged</label>
                      <input data-ai-rem-field="Date_Logged" data-ai-rem-idx="${idx}" type="date" value="${escapeHtml(rem.Date_Logged)}" class="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]" />
                    </div>
                    <div>
                      <label class="block text-[10px] font-semibold text-slate-600 mb-0.5">Reminder Date</label>
                      <input data-ai-rem-field="Reminder_Date" data-ai-rem-idx="${idx}" type="date" value="${escapeHtml(rem.Reminder_Date)}" class="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold" />
                    </div>
                  </div>
                </div>`
                )
                .join('')}
            </div>`
              : ''
          }

          <!-- Action Buttons -->
          <div class="pt-2 border-t border-slate-100 flex items-center gap-2.5">
            <button id="aiDiscardPreviewBtn" type="button" class="flex-1 py-2.5 px-4 rounded-xl border border-slate-200 text-slate-700 font-semibold text-xs hover:bg-slate-50">
              Discard
            </button>
            <button id="aiConfirmSaveBtn" type="button" class="tap-scale flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-sm inline-flex items-center justify-center gap-1.5">
              ${ICONS.check} Confirm &amp; Save
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function renderAiEntryTab() {
    const container = document.getElementById('view-ai');
    const hasKey = Boolean(getGeminiApiKey());
    const modelId = getGeminiModel();
    const speechSupported = Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

    container.innerHTML = `
      <!-- Model & Key Status Bar -->
      <div class="rounded-2xl bg-white border border-slate-200/80 px-3.5 py-2.5 shadow-card mb-3 flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 min-w-0">
          <span class="w-2 h-2 rounded-full ${hasKey ? 'bg-emerald-500' : 'bg-amber-500'} shrink-0"></span>
          <div class="min-w-0">
            <p class="text-xs font-bold text-slate-800 truncate">${escapeHtml(getModelDisplayLabel(modelId))}</p>
            <p class="text-[10px] text-slate-500 truncate">${hasKey ? 'API key saved locally' : 'No API key — tap Settings or paste JSON'}</p>
          </div>
        </div>
        <button id="aiOpenSettingsBtn" type="button" class="tap-scale shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold">
          ${ICONS.settings} Settings
        </button>
      </div>

      ${
        state.aiLastSaved
          ? `
        <div class="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 mb-3 flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-emerald-900">
            <span class="w-7 h-7 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">${ICONS.check}</span>
            <div class="text-xs">
              <p class="font-bold">${escapeHtml(state.aiLastSaved.summary)}</p>
              <p class="text-emerald-700">Added cleanly to LocalStorage.</p>
            </div>
          </div>
          <div class="flex items-center gap-1.5">
            ${
              state.aiLastSaved.studentId
                ? `<button type="button" id="aiSavedOpenStudentBtn" class="px-2.5 py-1.5 rounded-lg bg-white border border-emerald-200 text-emerald-800 text-[11px] font-bold">Open Profile</button>`
                : ''
            }
            ${
              state.aiLastSaved.hasReminders
                ? `<button type="button" id="aiSavedOpenRemindersBtn" class="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">Reminders</button>`
                : ''
            }
          </div>
        </div>`
          : ''
      }

      ${
        state.aiError
          ? `
        <div class="rounded-2xl bg-rose-50 border border-rose-200 p-3.5 mb-3 flex items-start gap-2 text-rose-800 text-xs">
          ${ICONS.warning}
          <div class="flex-1">
            <p class="font-semibold leading-relaxed">${escapeHtml(state.aiError)}</p>
            ${
              !hasKey
                ? `<button type="button" id="aiErrorSettingsBtn" class="mt-1.5 underline font-bold text-rose-900">Open Settings</button>`
                : ''
            }
          </div>
          <button type="button" id="aiDismissErrorBtn" class="text-rose-400 hover:text-rose-700" aria-label="Dismiss error">${ICONS.close}</button>
        </div>`
          : ''
      }

      <!-- Raw Note Input Card -->
      <div class="rounded-2xl bg-white border border-slate-200/80 p-4 shadow-card mb-3">
        <div class="flex items-center justify-between gap-2 mb-2">
          <label for="aiRawNoteInput" class="text-sm font-bold text-slate-900">Quick Note (English / Hinglish)</label>
          ${
            speechSupported
              ? `<button id="aiVoiceBtn" type="button" class="tap-scale inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold ${state.aiListening ? 'bg-rose-600 text-white animate-pulse' : 'bg-brand-50 text-brand-700 hover:bg-brand-100'}">
                  ${ICONS.mic}
                  <span>${state.aiListening ? 'Listening…' : 'Dictate'}</span>
                </button>`
              : ''
          }
        </div>

        <textarea
          id="aiRawNoteInput"
          rows="5"
          placeholder="${escapeHtml(AI_EXAMPLE_NOTE)}"
          class="w-full p-3 rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"
        >${escapeHtml(state.aiRawNote)}</textarea>

        <div class="mt-2 flex items-center justify-between gap-2">
          <button id="aiTryExampleBtn" type="button" class="text-xs font-semibold text-brand-700 hover:underline">Try example note</button>
          <button id="aiClearNoteBtn" type="button" class="text-xs font-medium text-slate-400 hover:text-slate-600">Clear</button>
        </div>

        <button
          id="aiProcessBtn"
          type="button"
          ${state.aiLoading ? 'disabled' : ''}
          class="tap-scale mt-3 w-full py-3 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-sm font-bold shadow-sm inline-flex items-center justify-center gap-2"
        >
          ${state.aiLoading ? `${ICONS.spinner} Processing with Gemini…` : `${ICONS.sparkle} Process with Gemini`}
        </button>
      </div>

      <!-- Editable Parsed Preview Card -->
      ${renderAiPreviewCard()}

      <!-- Paste JSON Manually Option (No API Key Needed) -->
      <div class="rounded-2xl bg-white border border-slate-200/80 shadow-card overflow-hidden">
        <button id="aiToggleManualJsonBtn" type="button" class="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-slate-50">
          <div class="flex items-center gap-2">
            <span class="text-brand-700">${ICONS.code}</span>
            <div>
              <h3 class="text-xs font-bold text-slate-900">Paste JSON Manually</h3>
              <p class="text-[11px] text-slate-500">Use parsed JSON directly without an API key</p>
            </div>
          </div>
          <span class="text-xs font-semibold text-brand-700">${state.aiShowManualJson ? 'Hide' : 'Open'}</span>
        </button>

        ${
          state.aiShowManualJson
            ? `
          <div class="px-4 pb-4 pt-2 border-t border-slate-100 space-y-2.5">
            <div class="flex flex-wrap items-center gap-2">
              <button id="aiCopyPromptBtn" type="button" class="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1">
                ${ICONS.copy} Copy AI Prompt
              </button>
              <button id="aiInsertSampleJsonBtn" type="button" class="px-2.5 py-1.5 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-700 text-[11px] font-semibold">
                Insert Sample JSON
              </button>
            </div>
            <textarea
              id="aiManualJsonInput"
              rows="6"
              spellcheck="false"
              placeholder='Paste JSON with "students", "participation_logs", and "reminders"...'
              class="w-full p-3 rounded-xl border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-800 focus:bg-white focus:outline-none focus:ring-2 focus:ring-brand-500/25 focus:border-brand-600"
            >${escapeHtml(state.aiManualJson)}</textarea>
            <button id="aiPreviewManualJsonBtn" type="button" class="tap-scale w-full py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold">
              Preview JSON
            </button>
          </div>`
            : ''
        }
      </div>
    `;

    // Wire AI Entry controls
    container.querySelector('#aiOpenSettingsBtn').addEventListener('click', openSettingsModal);
    const errSettings = container.querySelector('#aiErrorSettingsBtn');
    if (errSettings) errSettings.addEventListener('click', openSettingsModal);
    const dismissErr = container.querySelector('#aiDismissErrorBtn');
    if (dismissErr) dismissErr.addEventListener('click', () => { state.aiError = ''; renderAiEntryTab(); });

    const savedProfileBtn = container.querySelector('#aiSavedOpenStudentBtn');
    if (savedProfileBtn) {
      savedProfileBtn.addEventListener('click', () => {
        const sid = state.aiLastSaved.studentId;
        state.aiLastSaved = null;
        openStudentDetail(sid, 'logs');
      });
    }
    const savedRemBtn = container.querySelector('#aiSavedOpenRemindersBtn');
    if (savedRemBtn) {
      savedRemBtn.addEventListener('click', () => {
        state.aiLastSaved = null;
        state.reminderFilter = 'Pending';
        switchTab('reminders');
      });
    }

    const noteEl = container.querySelector('#aiRawNoteInput');
    noteEl.addEventListener('input', (e) => {
      state.aiRawNote = e.target.value;
    });

    const voiceBtn = container.querySelector('#aiVoiceBtn');
    if (voiceBtn) voiceBtn.addEventListener('click', toggleVoiceDictation);

    container.querySelector('#aiTryExampleBtn').addEventListener('click', () => {
      state.aiRawNote = AI_EXAMPLE_NOTE;
      noteEl.value = AI_EXAMPLE_NOTE;
      noteEl.focus();
    });
    container.querySelector('#aiClearNoteBtn').addEventListener('click', () => {
      state.aiRawNote = '';
      state.aiError = '';
      noteEl.value = '';
    });
    container.querySelector('#aiProcessBtn').addEventListener('click', () => {
      const note = state.aiRawNote.trim();
      if (!note) {
        state.aiError = 'Please type or dictate a note first.';
        renderAiEntryTab();
        return;
      }
      callGeminiApi(note);
    });

    // Manual JSON controls
    container.querySelector('#aiToggleManualJsonBtn').addEventListener('click', () => {
      state.aiShowManualJson = !state.aiShowManualJson;
      renderAiEntryTab();
    });
    const manualEl = container.querySelector('#aiManualJsonInput');
    if (manualEl) {
      manualEl.addEventListener('input', (e) => {
        state.aiManualJson = e.target.value;
      });
      container.querySelector('#aiCopyPromptBtn').addEventListener('click', copyPromptForExternalAi);
      container.querySelector('#aiInsertSampleJsonBtn').addEventListener('click', () => {
        state.aiManualJson = buildSampleManualJson();
        manualEl.value = state.aiManualJson;
      });
      container.querySelector('#aiPreviewManualJsonBtn').addEventListener('click', () => {
        const raw = state.aiManualJson.trim();
        if (!raw) {
          state.aiError = 'Paste JSON text before tapping Preview.';
          renderAiEntryTab();
          return;
        }
        try {
          const parsed = JSON.parse(stripCodeFences(raw));
          state.aiPreview = normalizeAiPayload(parsed);
          state.aiError = '';
          state.aiLastSaved = null;
          renderAiEntryTab();
          showToast('JSON validated — review & confirm');
          setTimeout(() => {
            document.getElementById('aiPreviewCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          }, 50);
        } catch (err) {
          state.aiError = `Invalid JSON: ${err.message}`;
          renderAiEntryTab();
        }
      });
    }

    // Preview card interactive bindings
    if (state.aiPreview) {
      container.querySelectorAll('[data-ai-student-link]').forEach((sel) => {
        sel.addEventListener('change', (e) => {
          const idx = Number(sel.dataset.aiStudentLink);
          const slot = state.aiPreview.students[idx];
          if (!slot) return;
          if (e.target.value === '__new__') {
            slot.match_status = 'new';
            slot.existing_student_id = '';
          } else {
            slot.match_status = 'existing';
            slot.existing_student_id = e.target.value;
          }
          renderAiEntryTab();
        });
      });

      container.querySelectorAll('[data-ai-st-field]').forEach((inp) => {
        const field = inp.dataset.aiStField;
        const idx = Number(inp.dataset.aiStIdx);
        inp.addEventListener(inp.tagName === 'SELECT' ? 'change' : 'input', (e) => {
          state.aiPreview.students[idx][field] = e.target.value;
          if (inp.tagName === 'SELECT') {
            renderAiEntryTab();
          }
        });
        if (field === 'Class_Sec') {
          inp.addEventListener('change', () => renderAiEntryTab());
        }
      });

      container.querySelectorAll('[data-ai-st-tag]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.aiStIdx);
          const tag = btn.dataset.aiStTag;
          const slot = state.aiPreview.students[idx];
          const tags = slot.Talent_Tags || [];
          slot.Talent_Tags = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
          renderAiEntryTab();
        });
      });

      container.querySelectorAll('[data-ai-log-field]').forEach((inp) => {
        inp.addEventListener(inp.tagName === 'SELECT' || inp.type === 'date' ? 'change' : 'input', (e) => {
          state.aiPreview.participation_logs[Number(inp.dataset.aiLogIdx)][inp.dataset.aiLogField] = e.target.value;
        });
      });
      container.querySelectorAll('[data-ai-remove-log]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.aiPreview.participation_logs.splice(Number(btn.dataset.aiRemoveLog), 1);
          renderAiEntryTab();
        });
      });

      container.querySelectorAll('[data-ai-rem-field]').forEach((inp) => {
        inp.addEventListener(inp.type === 'date' ? 'change' : 'input', (e) => {
          state.aiPreview.reminders[Number(inp.dataset.aiRemIdx)][inp.dataset.aiRemField] = e.target.value;
        });
      });
      container.querySelectorAll('[data-ai-remove-rem]').forEach((btn) => {
        btn.addEventListener('click', () => {
          state.aiPreview.reminders.splice(Number(btn.dataset.aiRemoveRem), 1);
          renderAiEntryTab();
        });
      });

      container.querySelector('#aiDiscardPreviewBtn').addEventListener('click', () => {
        state.aiPreview = null;
        renderAiEntryTab();
        showToast('Preview discarded', 'info');
      });
      container.querySelector('#aiConfirmSaveBtn').addEventListener('click', saveAiPreviewToStore);
    }
  }

  /* =========================================================
     OFFLINE INDICATOR & PWA SERVICE WORKER
  ========================================================= */
  function updateConnectionStatus() {
    const dot = document.getElementById('offlineStatusDot');
    const text = document.getElementById('offlineStatusText');
    const shortEl = document.getElementById('offlineStatusShort');
    if (navigator.onLine) {
      dot.className = 'w-2 h-2 sm:w-1.5 sm:h-1.5 rounded-full bg-emerald-400';
      if (text) text.textContent = 'Offline Ready';
      if (shortEl) shortEl.textContent = 'Ready';
    } else {
      dot.className = 'w-2 h-2 sm:w-1.5 sm:h-1.5 rounded-full bg-amber-400';
      if (text) text.textContent = 'Offline Mode';
      if (shortEl) shortEl.textContent = 'Offline';
    }
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  /* =========================================================
     INITIALIZATION
  ========================================================= */
  function bindGlobalEvents() {
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    document.getElementById('headerSettingsBtn').addEventListener('click', openSettingsModal);
    document.getElementById('headerAddStudentBtn').addEventListener('click', () => {
      openStudentForm('add');
    });

    // Settings modal bindings
    document.getElementById('settingsBackdrop').addEventListener('click', closeSettingsModal);
    document.getElementById('closeSettingsBtn').addEventListener('click', closeSettingsModal);
    document.getElementById('cancelSettingsBtn').addEventListener('click', closeSettingsModal);
    document.getElementById('settingsForm').addEventListener('submit', handleSettingsSubmit);
    document.getElementById('settingsApiKey').addEventListener('input', (e) => {
      updateSettingsStatusPreview(e.target.value);
      setSettingsTestBanner('', '');
    });
    document.getElementById('settingsModelSelect').addEventListener('change', () => {
      setSettingsTestBanner('', '');
    });
    document.getElementById('testGeminiConnBtn').addEventListener('click', testGeminiConnection);
    document.getElementById('toggleApiKeyVisibilityBtn').addEventListener('click', () => {
      const inp = document.getElementById('settingsApiKey');
      const showing = inp.type === 'text';
      inp.type = showing ? 'password' : 'text';
      document.getElementById('eyeIconShow').classList.toggle('hidden', !showing);
      document.getElementById('eyeIconHide').classList.toggle('hidden', showing);
    });
    document.getElementById('clearApiKeyBtn').addEventListener('click', () => {
      document.getElementById('settingsApiKey').value = '';
      localStorage.removeItem(STORAGE_KEYS.geminiApiKey);
      updateSettingsStatusPreview('');
      setSettingsTestBanner('', '');
      showToast('Gemini API key removed', 'info');
      if (state.tab === 'ai') renderAiEntryTab();
    });

    document.getElementById('headerSyncBtn').addEventListener('click', () => {
      syncFromGoogleSheets();
    });
    const resetSyncBtn = document.getElementById('resetSyncUrlBtn');
    if (resetSyncBtn) {
      resetSyncBtn.addEventListener('click', () => {
        const inp = document.getElementById('settingsSyncUrl');
        if (inp) inp.value = DEFAULT_SYNC_URL;
        showToast('Default Sync URL restored (tap Save)', 'info');
      });
    }

    // Student Detail modal dismiss
    document.getElementById('studentDetailBackdrop').addEventListener('click', closeStudentDetail);

    // Student Form modal bindings
    document.getElementById('studentFormBackdrop').addEventListener('click', closeStudentForm);
    document.getElementById('closeStudentFormBtn').addEventListener('click', closeStudentForm);
    document.getElementById('cancelStudentFormBtn').addEventListener('click', closeStudentForm);
    document.getElementById('studentForm').addEventListener('submit', handleStudentFormSubmit);

    ['sfSchool', 'sfClassSec', 'sfGrade'].forEach((id) => {
      document.getElementById(id).addEventListener('input', updateStudentFormPreviews);
      document.getElementById(id).addEventListener('change', updateStudentFormPreviews);
    });

    // Confirm modal backdrop dismiss
    document.getElementById('confirmBackdrop').addEventListener('click', closeConfirmModal);
    document.getElementById('closeSyncProgressBtn').addEventListener('click', closeSyncProgressModal);

    // Escape key closes open modal
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!document.getElementById('syncProgressModal').classList.contains('hidden')) {
        if (!state.isSyncing) closeSyncProgressModal();
      } else if (!document.getElementById('confirmModal').classList.contains('hidden')) closeConfirmModal();
      else if (!document.getElementById('settingsModal').classList.contains('hidden')) closeSettingsModal();
      else if (!document.getElementById('studentFormModal').classList.contains('hidden')) closeStudentForm();
      else if (!document.getElementById('studentDetailModal').classList.contains('hidden')) closeStudentDetail();
    });

    // File import inputs
    document.getElementById('importJsonInput').addEventListener('change', (e) => {
      handleJsonFileSelected(e.target.files[0]);
    });
    document.getElementById('importCsvInput').addEventListener('change', (e) => {
      handleCsvFileSelected(e.target.files[0]);
    });

    // Online / offline listeners
    window.addEventListener('online', updateConnectionStatus);
    window.addEventListener('offline', updateConnectionStatus);

    // Android Chrome install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      if (state.tab === 'data') renderDataTab();
    });
  }

  function init() {
    loadData();
    bindGlobalEvents();
    updateConnectionStatus();
    switchTab('dashboard');
    registerServiceWorker();
    // Automatically fetch latest shared team data when online
    if (getSyncUrl() && navigator.onLine) {
      syncFromGoogleSheets();
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
