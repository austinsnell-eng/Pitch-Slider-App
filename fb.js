// Pitch Match © 2026 Austin Snell. All rights reserved.
// Connection to the Pitch Match Firebase project, shared by the student app (cloud.js) and the teacher page.
// These values are meant to be public: what each person may read or change is set by the security rules
// (firestore.rules), not by keeping this file secret.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut }
  from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, query, where, increment, serverTimestamp, writeBatch }
  from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

export const firebaseConfig = {
  apiKey: 'AIzaSyCLUXeG707yBUNED9YF_PPnuv6Eduy1on8',
  authDomain: 'pitch-match-ea23e.firebaseapp.com',
  projectId: 'pitch-match-ea23e',
  storageBucket: 'pitch-match-ea23e.firebasestorage.app',
  messagingSenderId: '513875249626',
  appId: '1:513875249626:web:f19df604a29f5d30e798e3'
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export { onAuthStateChanged, signOut, doc, getDoc, setDoc, updateDoc, deleteDoc, addDoc, collection, getDocs, query, where, increment, serverTimestamp, writeBatch };

// Google sign-in: a pop-up where the browser allows one, otherwise a full-page redirect.
export async function signIn() {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  try { return await signInWithPopup(auth, p); }
  catch (e) {
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment') return signInWithRedirect(auth, p);
    if (e.code === 'auth/popup-closed-by-user' || e.code === 'auth/cancelled-popup-request') return null;
    throw e;
  }
}
getRedirectResult(auth).catch(() => {});

// A calendar day in the singer's own time zone, as "2026-12-18".
export const dk = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const daysAgo = n => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d; };

// What went wrong, in words a teacher or student can act on.
export function why(e) {
  const c = e && e.code || '';
  if (c === 'auth/unauthorized-domain') return 'This web address isn’t allowed to sign in yet. Add it under Authentication → Settings → Authorized domains in Firebase.';
  if (c === 'auth/network-request-failed' || c === 'unavailable') return 'No internet connection. Try again when you’re online.';
  if (c === 'auth/admin-restricted-operation' || c === 'auth/user-disabled') return 'Your school account isn’t allowed to sign in to this app yet. Ask your teacher.';
  if (c === 'permission-denied') return 'You don’t have permission to do that.';
  return 'Something went wrong' + (c ? ` (${c})` : '') + '. Try again.';
}
