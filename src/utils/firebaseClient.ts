import { initializeApp, getApps, getApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  collection,
  getDocs,
  query,
  orderBy,
  limit,
} from "firebase/firestore";

const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
const storageBucket = import.meta.env.VITE_FIREBASE_STORAGE_BUCKET;
const messagingSenderId = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID;
const appId = import.meta.env.VITE_FIREBASE_APP_ID;

export const isFirebaseConfigured: boolean = Boolean(
  apiKey && authDomain && projectId && appId,
);

const app = isFirebaseConfigured
  ? getApps().length > 0
    ? getApp()
    : initializeApp({
        apiKey,
        authDomain,
        projectId,
        storageBucket,
        messagingSenderId,
        appId,
      })
  : null;

const auth = app ? getAuth(app) : null;
const db = app ? getFirestore(app) : null;
const googleProvider = new GoogleAuthProvider();

export interface RankingEntry {
  rank: number;
  uid: string;
  nickname: string;
  score: number;
  updatedAt?: number;
}

export interface FirebaseUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
}

function removeUndefinedValues<T>(obj: T): T {
  if (obj === null || typeof obj !== "object") {
    return obj;
  }
  if (obj instanceof Date) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(removeUndefinedValues) as unknown as T;
  }
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    const val = (obj as Record<string, unknown>)[key];
    if (val !== undefined) {
      result[key] = removeUndefinedValues(val);
    }
  }
  return result as T;
}

export async function loginWithGoogle(): Promise<FirebaseUser> {
  if (!auth) {
    throw new Error(
      "Firebaseが設定されていません。環境変数（VITE_FIREBASE_*）を確認してください。",
    );
  }
  const cred = await signInWithPopup(auth, googleProvider);
  const u = cred.user;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    photoURL: u.photoURL,
  };
}

export async function loginWithEmail(
  email: string,
  pass: string,
): Promise<FirebaseUser> {
  if (!auth) {
    throw new Error("Firebaseが設定されていません。");
  }
  const trimmedEmail = email.trim();
  const cred = await signInWithEmailAndPassword(auth, trimmedEmail, pass);
  const u = cred.user;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName ?? trimmedEmail.split("@")[0],
    photoURL: u.photoURL,
  };
}

export async function registerWithEmail(
  email: string,
  pass: string,
): Promise<FirebaseUser> {
  if (!auth) {
    throw new Error("Firebaseが設定されていません。");
  }
  const trimmedEmail = email.trim();
  const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, pass);
  const u = cred.user;
  return {
    uid: u.uid,
    email: u.email,
    displayName: u.displayName ?? trimmedEmail.split("@")[0],
    photoURL: u.photoURL,
  };
}

export async function logoutFirebase(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

export function subscribeAuthState(
  callback: (user: FirebaseUser | null) => void,
): () => void {
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onAuthStateChanged(auth, (u) => {
    if (!u) {
      callback(null);
      return;
    }
    callback({
      uid: u.uid,
      email: u.email,
      displayName: u.displayName,
      photoURL: u.photoURL,
    });
  });
}

export async function syncStateToCloud<
  T extends Record<string, unknown> = Record<string, unknown>,
>(uid: string, state: Partial<T>): Promise<boolean> {
  if (!db) return false;
  const cleaned = removeUndefinedValues({ ...state, updatedAt: Date.now() });
  await setDoc(doc(db, "users", uid), cleaned, { merge: true });
  return true;
}

export async function fetchStateFromCloud<
  T extends Record<string, unknown> = Record<string, unknown>,
>(uid: string): Promise<Partial<T> | null> {
  if (!db) return null;
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  return snap.data() as Partial<T>;
}

export async function fetchRankings(
  type: "weekly" | "total" | "sa",
): Promise<RankingEntry[]> {
  if (!db) return [];
  const field =
    type === "weekly"
      ? "weeklyScore"
      : type === "sa"
        ? "saBestScore"
        : "totalScore";
  const q = query(
    collection(db, "rankings"),
    orderBy(field, "desc"),
    limit(50),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d, i) => {
    const data = d.data();
    return {
      rank: i + 1,
      uid: d.id,
      nickname: (data.nickname as string) || "名無し",
      score: Number(data[field] ?? 0),
      updatedAt: data.updatedAt as number | undefined,
    };
  });
}

export async function saveWordAiCacheToCloud(
  docId: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  if (!db) return false;
  try {
    const cleaned = removeUndefinedValues({ ...data, updatedAt: Date.now() });
    await setDoc(doc(db, "word_ai_cache", docId), cleaned, { merge: true });
    return true;
  } catch (err) {
    console.warn("Firestore word_ai_cache write error:", err);
    return false;
  }
}

export async function getWordAiCacheFromCloud(
  docId: string,
): Promise<Record<string, unknown> | null> {
  if (!db) return null;
  try {
    const snap = await getDoc(doc(db, "word_ai_cache", docId));
    if (snap.exists()) {
      return snap.data() as Record<string, unknown>;
    }
  } catch (err) {
    console.warn("Firestore word_ai_cache read error:", err);
  }
  return null;
}
