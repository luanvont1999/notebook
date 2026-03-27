import { initializeApp } from 'firebase/app'
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  type User,
} from 'firebase/auth'
import { getFirestore, enableIndexedDbPersistence } from 'firebase/firestore'

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
}

export function isFirebaseConfigured(): boolean {
  return !!(
    firebaseConfig.apiKey &&
    firebaseConfig.authDomain &&
    firebaseConfig.projectId
  )
}

let app: ReturnType<typeof initializeApp> | null = null
let db: ReturnType<typeof getFirestore> | null = null
let auth: ReturnType<typeof getAuth> | null = null

export function getFirebase(): {
  app: ReturnType<typeof initializeApp> | null
  db: ReturnType<typeof getFirestore> | null
  auth: ReturnType<typeof getAuth> | null
} {
  if (!isFirebaseConfigured()) return { app: null, db: null, auth: null }
  if (!app) {
    app = initializeApp(firebaseConfig)
    db = getFirestore(app)
    auth = getAuth(app)
    enableIndexedDbPersistence(db).catch((err) => {
      if (err.code === 'failed-precondition') {
        console.warn('Firestore persistence: nhiều tab đang mở')
      } else if (err.code === 'unimplemented') {
        console.warn('Firestore persistence: trình duyệt không hỗ trợ')
      }
    })
  }
  return { app, db, auth }
}

export async function ensureSignedIn(): Promise<string | null> {
  const { auth: a } = getFirebase()
  if (!a) return null
  const user = a.currentUser
  if (!user) return null
  // Đảm bảo token sẵn sàng trước khi Firestore dùng (tránh race condition)
  await user.getIdToken(true).catch(() => {})
  return user.uid
}

export function onAuthChange(callback: (user: User | null) => void): () => void {
  const { auth: a } = getFirebase()
  if (!a) return () => {}
  return onAuthStateChanged(a, callback)
}

export async function signInEmail(email: string, password: string): Promise<User> {
  const { auth: a } = getFirebase()
  if (!a) throw new Error('Firebase chưa cấu hình')
  const cred = await signInWithEmailAndPassword(a, email, password)
  return cred.user
}

export async function signUpEmail(email: string, password: string): Promise<User> {
  const { auth: a } = getFirebase()
  if (!a) throw new Error('Firebase chưa cấu hình')
  const cred = await createUserWithEmailAndPassword(a, email, password)
  return cred.user
}

export async function signInGoogle(): Promise<User> {
  const { auth: a } = getFirebase()
  if (!a) throw new Error('Firebase chưa cấu hình')
  const cred = await signInWithPopup(a, new GoogleAuthProvider())
  return cred.user
}

export async function signOut(): Promise<void> {
  const { auth: a } = getFirebase()
  if (a) await firebaseSignOut(a)
}
