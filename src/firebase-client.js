import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  collection,
  query,
  where,
  onSnapshot,
  setDoc,
  deleteDoc,
  getDocFromServer
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
let db;
try {
  db = initializeFirestore(
    app,
    {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      })
    },
    firebaseConfig.firestoreDatabaseId
  );
} catch (e) {
  db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
}
const auth = getAuth(app);

const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u ? u.uid : null,
      email: u ? u.email : null,
      emailVerified: u ? u.emailVerified : null,
      isAnonymous: u ? u.isAnonymous : null,
      tenantId: u ? u.tenantId : null,
      providerInfo:
        u && Array.isArray(u.providerData)
          ? u.providerData.map((p) => ({ providerId: p.providerId, email: p.email }))
          : []
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

function getStandaloneUrl() {
  const url = new URL(window.location.href);
  if (url.hostname === '127.0.0.1') {
    url.hostname = 'localhost';
  }
  return url.toString();
}

function normalizeLocalhostBeforeAuth() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return true;
  }
  return false;
}

function isEmbeddedFrame() {
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
}

function clampNumber(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function clampInt(val, min, max, fallback) {
  return Math.round(clampNumber(val, min, max, fallback));
}

let unsubProgress = null;
let unsubLessons = null;
let unsubWrongs = null;
let unsubCards = null;
let unsubJournal = null;

let latestBaseProgress = null;
let latestCloudLessons = {};
let latestCloudWrongs = {};
let latestCloudJournalIds = [];

let activeCallbacks = {
  onAuthChange: () => {},
  onProgressSnapshot: () => {},
  onCardsSnapshot: () => {},
  onJournalSnapshot: () => {},
  onSyncError: () => {},
  onPopupFallback: () => {}
};

function detachListeners() {
  if (unsubProgress) {
    unsubProgress();
    unsubProgress = null;
  }
  if (unsubLessons) {
    unsubLessons();
    unsubLessons = null;
  }
  if (unsubWrongs) {
    unsubWrongs();
    unsubWrongs = null;
  }
  if (unsubCards) {
    unsubCards();
    unsubCards = null;
  }
  if (unsubJournal) {
    unsubJournal();
    unsubJournal = null;
  }
  latestBaseProgress = null;
  latestCloudLessons = {};
  latestCloudWrongs = {};
  latestCloudJournalIds = [];
}

function emitMergedProgress() {
  const hasAny =
    Boolean(latestBaseProgress) ||
    Object.keys(latestCloudLessons).length > 0 ||
    Object.keys(latestCloudWrongs).length > 0;
  if (!hasAny) {
    activeCallbacks.onProgressSnapshot(null);
    return;
  }
  const base = latestBaseProgress || {
    activeLessonId: 1,
    activeStep: 0,
    freeMode: false,
    updatedAt: 0
  };
  activeCallbacks.onProgressSnapshot({
    activeLessonId: base.activeLessonId,
    activeStep: base.activeStep,
    freeMode: base.freeMode,
    completedLessons: { ...latestCloudLessons },
    wrongQuestions: { ...latestCloudWrongs },
    updatedAt: base.updatedAt
  });
}

async function signInWithGoogle() {
  if (normalizeLocalhostBeforeAuth()) {
    return null;
  }
  if (isEmbeddedFrame()) {
    activeCallbacks.onPopupFallback(getStandaloneUrl(), 'embedded-iframe');
  }
  try {
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    return cred.user;
  } catch (err) {
    const code = err && err.code ? String(err.code) : 'auth/unknown';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain'
    ) {
      activeCallbacks.onPopupFallback(getStandaloneUrl(), code);
    } else {
      activeCallbacks.onSyncError(err instanceof Error ? err.message : String(err));
    }
    return null;
  }
}

async function signOutUser() {
  detachListeners();
  await signOut(auth);
}

async function ensureSignedInForSave() {
  if (auth.currentUser) return auth.currentUser;
  return await signInWithGoogle();
}

function sanitizeCompletedLessons(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.keys(raw).forEach((k) => {
    const idNum = Number(k);
    if (!Number.isInteger(idNum) || idNum < 1 || idNum > 32) return;
    const item = raw[k];
    if (!item || typeof item !== 'object') return;
    out[String(idNum)] = {
      lessonId: idNum,
      score: clampInt(item.score, 0, 3, 0),
      total: clampInt(item.total, 1, 3, 3),
      passedAt: clampInt(item.passedAt, 0, 9999999999999, Date.now())
    };
  });
  return out;
}

function sanitizeWrongQuestions(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  Object.keys(raw).forEach((k) => {
    if (!/^([1-9]|[12][0-9]|3[0-2])_[0-2]$/.test(k)) return;
    const item = raw[k];
    if (!item || typeof item !== 'object') return;
    const parts = k.split('_');
    const lessonId = Number(parts[0]);
    const qIdx = Number(parts[1]);
    out[k] = {
      qKey: k,
      lessonId,
      qIdx,
      wrongCount: clampInt(item.wrongCount, 1, 1000, 1),
      lastWrongAt: clampInt(item.lastWrongAt, 0, 9999999999999, Date.now())
    };
  });
  return out;
}

async function saveProgress(progressData) {
  const user = await ensureSignedInForSave();
  if (!user) return false;

  const basePayload = {
    ownerId: user.uid,
    activeLessonId: clampInt(progressData.activeLessonId, 1, 32, 1),
    activeStep: clampInt(progressData.activeStep, 0, 3, 0),
    freeMode: Boolean(progressData.freeMode),
    updatedAt: Date.now()
  };

  const nextLessons = sanitizeCompletedLessons(progressData.completedLessons);
  const nextWrongs = sanitizeWrongQuestions(progressData.wrongQuestions);

  try {
    await setDoc(doc(db, 'learningProgress', user.uid), basePayload);

    for (const [lidStr, item] of Object.entries(nextLessons)) {
      const prev = latestCloudLessons[lidStr];
      if (
        !prev ||
        prev.score !== item.score ||
        prev.total !== item.total ||
        prev.passedAt !== item.passedAt
      ) {
        await setDoc(doc(db, 'lessonResults', `${user.uid}__${lidStr}`), {
          ownerId: user.uid,
          lessonId: item.lessonId,
          score: item.score,
          total: item.total,
          passedAt: item.passedAt
        });
      }
    }

    for (const [qKey, item] of Object.entries(nextWrongs)) {
      const prev = latestCloudWrongs[qKey];
      if (
        !prev ||
        prev.wrongCount !== item.wrongCount ||
        prev.lastWrongAt !== item.lastWrongAt
      ) {
        await setDoc(doc(db, 'wrongQuestions', `${user.uid}__${qKey}`), {
          ownerId: user.uid,
          qKey: item.qKey,
          lessonId: item.lessonId,
          qIdx: item.qIdx,
          wrongCount: item.wrongCount,
          lastWrongAt: item.lastWrongAt
        });
      }
    }

    for (const existingKey of Object.keys(latestCloudWrongs)) {
      if (!nextWrongs[existingKey]) {
        await deleteDoc(doc(db, 'wrongQuestions', `${user.uid}__${existingKey}`));
      }
    }

    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, `learningProgress/${user.uid}`);
    } catch (wrapped) {
      activeCallbacks.onSyncError(wrapped.message);
    }
    return false;
  }
}

async function saveConceptCard(conceptId, cardData) {
  if (!/^c([1-9]|[12][0-9]|3[0-2])_[12]$/.test(conceptId)) return false;
  const user = await ensureSignedInForSave();
  if (!user) return false;
  const docId = `${user.uid}__${conceptId}`;
  const path = `conceptCards/${docId}`;
  const mastery = cardData.mastery === 'mastered' ? 'mastered' : 'review';
  const note = String(cardData.note || '').slice(0, 2000);
  const payload = {
    ownerId: user.uid,
    conceptId,
    mastery,
    note,
    intervalDays: clampNumber(cardData.intervalDays, 0, 3650, 0),
    reps: clampInt(cardData.reps, 0, 1000, 0),
    ease: Number(clampNumber(cardData.ease, 1.3, 4.0, 2.5).toFixed(2)),
    nextReviewAt: clampInt(cardData.nextReviewAt, 0, 9999999999999, Date.now()),
    lastReviewedAt: clampInt(cardData.lastReviewedAt, 0, 9999999999999, 0),
    updatedAt: Date.now()
  };
  try {
    await setDoc(doc(db, 'conceptCards', docId), payload);
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrapped) {
      activeCallbacks.onSyncError(wrapped.message);
    }
    return false;
  }
}

async function saveJournalEntry(entryData) {
  const user = await ensureSignedInForSave();
  if (!user) return false;
  const now = Date.now();
  const entryId =
    entryData && typeof entryData.entryId === 'string' && /^j_[0-9]{10,16}$/.test(entryData.entryId)
      ? entryData.entryId
      : `j_${now}`;
  const title = String((entryData && entryData.title) || '').trim().slice(0, 120);
  const content = String((entryData && entryData.content) || '').trim().slice(0, 1500);
  if (!title || !content) return false;
  const allowedTags = ['observe', 'plan', 'caution', 'review'];
  const tag = allowedTags.includes(entryData.tag) ? entryData.tag : 'observe';
  const lessonId = clampInt(entryData.lessonId, 0, 32, 0);
  const createdAt = clampInt(entryData.createdAt, 0, 9999999999999, now);
  const updatedAt = Math.max(createdAt, now);

  const docId = `${user.uid}__${entryId}`;
  const path = `studyJournal/${docId}`;
  try {
    await setDoc(doc(db, 'studyJournal', docId), {
      ownerId: user.uid,
      entryId,
      title,
      content,
      tag,
      lessonId,
      createdAt,
      updatedAt
    });
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch (wrapped) {
      activeCallbacks.onSyncError(wrapped.message);
    }
    return false;
  }
}

async function deleteJournalEntry(entryId) {
  const user = auth.currentUser;
  if (!user) return false;
  if (typeof entryId !== 'string' || !/^j_[0-9]{10,16}$/.test(entryId)) return false;
  const docId = `${user.uid}__${entryId}`;
  const path = `studyJournal/${docId}`;
  try {
    await deleteDoc(doc(db, 'studyJournal', docId));
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.DELETE, path);
    } catch (wrapped) {
      activeCallbacks.onSyncError(wrapped.message);
    }
    return false;
  }
}

async function resetUserCloudData(existingConceptIds) {
  const user = auth.currentUser;
  if (!user) return false;
  try {
    await deleteDoc(doc(db, 'learningProgress', user.uid));

    for (const lidStr of Object.keys(latestCloudLessons)) {
      if (/^([1-9]|[12][0-9]|3[0-2])$/.test(lidStr)) {
        await deleteDoc(doc(db, 'lessonResults', `${user.uid}__${lidStr}`));
      }
    }

    for (const qKey of Object.keys(latestCloudWrongs)) {
      if (/^([1-9]|[12][0-9]|3[0-2])_[0-2]$/.test(qKey)) {
        await deleteDoc(doc(db, 'wrongQuestions', `${user.uid}__${qKey}`));
      }
    }

    const ids = Array.isArray(existingConceptIds) ? existingConceptIds : [];
    for (const cid of ids) {
      if (!/^c([1-9]|[12][0-9]|3[0-2])_[12]$/.test(cid)) continue;
      await deleteDoc(doc(db, 'conceptCards', `${user.uid}__${cid}`));
    }

    for (const jid of latestCloudJournalIds) {
      if (/^j_[0-9]{10,16}$/.test(jid)) {
        await deleteDoc(doc(db, 'studyJournal', `${user.uid}__${jid}`));
      }
    }
    return true;
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.DELETE, `learningProgress/${user.uid}`);
    } catch (wrapped) {
      activeCallbacks.onSyncError(wrapped.message);
    }
    return false;
  }
}

function init(callbacks) {
  activeCallbacks = { ...activeCallbacks, ...(callbacks || {}) };
  if (normalizeLocalhostBeforeAuth()) {
    return;
  }

  onAuthStateChanged(auth, (user) => {
    detachListeners();
    if (!user) {
      activeCallbacks.onAuthChange(null);
      return;
    }

    activeCallbacks.onAuthChange({
      uid: user.uid,
      displayName: user.displayName || '',
      email: user.email || '',
      photoURL: user.photoURL || ''
    });

    const progressRef = doc(db, 'learningProgress', user.uid);
    getDocFromServer(progressRef).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('the client is offline')) {
        console.error('Connectivity check: client appears offline or misconfigured.');
      }
    });

    unsubProgress = onSnapshot(
      progressRef,
      (snap) => {
        latestBaseProgress = snap.exists() ? snap.data() : null;
        emitMergedProgress();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `learningProgress/${user.uid}`);
        } catch (wrapped) {
          activeCallbacks.onSyncError(wrapped.message);
        }
      }
    );

    const lessonsQuery = query(
      collection(db, 'lessonResults'),
      where('ownerId', '==', user.uid)
    );
    unsubLessons = onSnapshot(
      lessonsQuery,
      (snap) => {
        const map = {};
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && Number.isInteger(data.lessonId)) {
            map[String(data.lessonId)] = {
              score: data.score,
              total: data.total,
              passedAt: data.passedAt
            };
          }
        });
        latestCloudLessons = map;
        emitMergedProgress();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'lessonResults');
        } catch (wrapped) {
          activeCallbacks.onSyncError(wrapped.message);
        }
      }
    );

    const wrongsQuery = query(
      collection(db, 'wrongQuestions'),
      where('ownerId', '==', user.uid)
    );
    unsubWrongs = onSnapshot(
      wrongsQuery,
      (snap) => {
        const map = {};
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.qKey) {
            map[data.qKey] = {
              lessonId: data.lessonId,
              qIdx: data.qIdx,
              wrongCount: data.wrongCount,
              lastWrongAt: data.lastWrongAt
            };
          }
        });
        latestCloudWrongs = map;
        emitMergedProgress();
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'wrongQuestions');
        } catch (wrapped) {
          activeCallbacks.onSyncError(wrapped.message);
        }
      }
    );

    const cardsQuery = query(
      collection(db, 'conceptCards'),
      where('ownerId', '==', user.uid)
    );
    unsubCards = onSnapshot(
      cardsQuery,
      (snap) => {
        const cardsMap = {};
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.conceptId) {
            cardsMap[data.conceptId] = data;
          }
        });
        activeCallbacks.onCardsSnapshot(cardsMap);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'conceptCards');
        } catch (wrapped) {
          activeCallbacks.onSyncError(wrapped.message);
        }
      }
    );

    const journalQuery = query(
      collection(db, 'studyJournal'),
      where('ownerId', '==', user.uid)
    );
    unsubJournal = onSnapshot(
      journalQuery,
      (snap) => {
        const entries = [];
        const ids = [];
        snap.forEach((docSnap) => {
          const data = docSnap.data();
          if (data && data.entryId) {
            entries.push(data);
            ids.push(data.entryId);
          }
        });
        entries.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        latestCloudJournalIds = ids;
        activeCallbacks.onJournalSnapshot(entries);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'studyJournal');
        } catch (wrapped) {
          activeCallbacks.onSyncError(wrapped.message);
        }
      }
    );
  });
}

window.FinCloudSync = {
  init,
  signIn: signInWithGoogle,
  signOut: signOutUser,
  ensureSignedInForSave,
  saveProgress,
  saveConceptCard,
  saveJournalEntry,
  deleteJournalEntry,
  resetUserCloudData,
  getCurrentUser: () => auth.currentUser,
  isEmbeddedFrame,
  getStandaloneUrl
};
