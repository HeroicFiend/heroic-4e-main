<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword, isUsernameTaken, claimUsername } from '../firebase.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import ModalBase from './ui/ModalBase.vue';

const { trackLogin, trackSignUp, trackUsernameClaimed } = useAnalytics();

const emit = defineEmits<{ close: [] }>();

type Mode = 'sign-in' | 'sign-up' | 'reset';
const mode = ref<Mode>('sign-in');
const email = ref('');
const password = ref('');
const username = ref('');
const error = ref('');
const loading = ref(false);
const resetSent = ref(false);

// Username availability check (sign-up only)
const checkingUsername = ref(false);
const usernameAvailable = ref<boolean | null>(null);
// Mixed case allowed for display (uniqueness stays case-insensitive via the
// lowercase usernames index) — so handles can read "HeroicFiend", not just
// "heroicfiend".
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;

const usernameValidationMsg = computed(() => {
  const v = username.value;
  if (!v) return '';
  if (v.length < 3) return 'At least 3 characters';
  if (v.length > 20) return 'Max 20 characters';
  if (!/^[a-zA-Z0-9_]+$/.test(v)) return 'Letters, numbers, and underscores only';
  return '';
});

const usernameFormatOk = computed(() => USERNAME_RE.test(username.value));

let checkTimer: ReturnType<typeof setTimeout> | null = null;
watch(username, (val) => {
  usernameAvailable.value = null;
  if (checkTimer) clearTimeout(checkTimer);
  if (!USERNAME_RE.test(val)) return;
  checkingUsername.value = true;
  checkTimer = setTimeout(async () => {
    try {
      usernameAvailable.value = !(await isUsernameTaken(val));
    } catch {
      usernameAvailable.value = null;
    } finally {
      checkingUsername.value = false;
    }
  }, 500);
});

function onUsernameInput(e: Event) {
  username.value = (e.target as HTMLInputElement).value.replace(/[^a-zA-Z0-9_]/g, '');
}

const title = computed(() => {
  if (mode.value === 'sign-up') return 'Create Account';
  if (mode.value === 'reset') return 'Reset Password';
  return 'Sign In';
});

const signUpReady = computed(() =>
  email.value &&
  password.value.length >= 6 &&
  usernameFormatOk.value &&
  usernameAvailable.value === true
);

async function handleEmailSubmit() {
  error.value = '';
  loading.value = true;
  try {
    if (mode.value === 'reset') {
      await resetPassword(email.value);
      resetSent.value = true;
      return;
    }
    if (mode.value === 'sign-up') {
      // Double-check username availability before creating account
      const taken = await isUsernameTaken(username.value);
      if (taken) { error.value = 'That username was just taken. Please choose another.'; return; }
      const uid = await signUpWithEmail(email.value, password.value);
      // Profile is created by auth store watcher; wait for it, then claim username.
      // Retry the claim a few times in case the profile document isn't ready yet.
      let claimed = false;
      for (let i = 0; i < 5 && !claimed; i++) {
        await new Promise(r => setTimeout(r, 500));
        try { await claimUsername(uid, username.value); claimed = true; } catch { /* retry */ }
      }
      trackSignUp('email');
      if (claimed) trackUsernameClaimed('signup');
    } else {
      await signInWithEmail(email.value, password.value);
      trackLogin('email');
    }
    emit('close');
  } catch (e: unknown) {
    const code = (e as { code?: string })?.code || '';
    if (code === 'auth/user-not-found') error.value = 'No account found with this email.';
    else if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') error.value = 'Invalid email or password.';
    else if (code === 'auth/email-already-in-use') error.value = 'An account with this email already exists.';
    else if (code === 'auth/weak-password') error.value = 'Password must be at least 6 characters.';
    else if (code === 'auth/invalid-email') error.value = 'Invalid email address.';
    else error.value = (e as Error)?.message || 'An error occurred.';
  } finally {
    loading.value = false;
  }
}

async function handleGoogle() {
  error.value = '';
  loading.value = true;
  try {
    await signInWithGoogle();
    trackLogin('google');
    emit('close');
  } catch (e: unknown) {
    if ((e as { code?: string })?.code !== 'auth/popup-closed-by-user') {
      error.value = (e as Error)?.message || 'Google sign in failed.';
    }
  } finally {
    loading.value = false;
  }
}

function switchMode(newMode: Mode) {
  mode.value = newMode;
  error.value = '';
  resetSent.value = false;
  username.value = '';
  usernameAvailable.value = null;
}
</script>

<template>
  <ModalBase :open="true" @update:open="val => { if (!val) $emit('close') }" :title="title" size="sm" :persistent="true">
    <!-- Google sign in (not shown on reset) -->
    <template v-if="mode !== 'reset'">
      <button class="google-btn" @click="handleGoogle" :disabled="loading">
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 01-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z" fill="#4285F4"/>
          <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
          <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
          <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
        </svg>
        Continue with Google
      </button>
      <div class="divider"><span>or</span></div>
    </template>

    <!-- Email form -->
    <form @submit.prevent="handleEmailSubmit" class="email-form">
      <input
        v-model="email"
        type="email"
        placeholder="Email address"
        class="form-input"
        required
        autocomplete="email"
      />
      <input
        v-if="mode !== 'reset'"
        v-model="password"
        type="password"
        placeholder="Password"
        class="form-input"
        required
        :minlength="mode === 'sign-up' ? 6 : undefined"
        autocomplete="current-password"
      />

      <!-- Username field — sign-up only -->
      <template v-if="mode === 'sign-up'">
        <div class="username-field">
          <div class="username-input-wrap" :class="{ 'username-input-wrap--ok': usernameAvailable === true && usernameFormatOk }">
            <span class="username-at">@</span>
            <input
              type="text"
              class="username-input"
              placeholder="username"
              :value="username"
              @input="onUsernameInput"
              maxlength="20"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
            />
            <span v-if="checkingUsername" class="username-status">…</span>
            <span v-else-if="usernameAvailable === true && usernameFormatOk" class="username-status username-status--ok">✓</span>
            <span v-else-if="usernameAvailable === false" class="username-status username-status--taken">✗</span>
          </div>
          <div class="username-hint"
            :class="{
              'username-hint--error': usernameValidationMsg || usernameAvailable === false,
              'username-hint--ok': usernameAvailable === true && usernameFormatOk,
            }"
          >
            <template v-if="usernameValidationMsg">{{ usernameValidationMsg }}</template>
            <template v-else-if="usernameAvailable === false">Username already taken.</template>
            <template v-else-if="usernameAvailable === true && usernameFormatOk">Available!</template>
            <template v-else>3–20 characters, letters, numbers, underscores.</template>
          </div>
        </div>
      </template>

      <div v-if="error" class="form-error">{{ error }}</div>
      <div v-if="resetSent" class="form-success">Password reset email sent! Check your inbox.</div>

      <button
        type="submit"
        class="submit-btn"
        :disabled="loading || (mode === 'sign-up' && !signUpReady)"
      >
        {{ loading ? 'Loading...' : mode === 'reset' ? 'Send Reset Email' : mode === 'sign-up' ? 'Create Account' : 'Sign In' }}
      </button>
    </form>

    <!-- Mode switchers -->
    <div class="mode-links">
      <template v-if="mode === 'sign-in'">
        <button class="link-btn" @click="switchMode('sign-up')">Don't have an account? Sign up</button>
        <button class="link-btn" @click="switchMode('reset')">Forgot password?</button>
      </template>
      <template v-else-if="mode === 'sign-up'">
        <button class="link-btn" @click="switchMode('sign-in')">Already have an account? Sign in</button>
      </template>
      <template v-else>
        <button class="link-btn" @click="switchMode('sign-in')">Back to sign in</button>
      </template>
    </div>
  </ModalBase>
</template>

<style scoped>
.google-btn {
  width: 100%; display: flex; align-items: center; justify-content: center; gap: var(--space-2);
  padding: var(--space-3); background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary);
  font-size: var(--text-sm); font-weight: 500; cursor: pointer;
  transition: background 0.15s;
}
.google-btn:hover { background: var(--bg-hover); }
.google-btn:disabled { opacity: 0.6; cursor: not-allowed; }

.divider {
  display: flex; align-items: center; gap: var(--space-3);
  margin: var(--space-4) 0; color: var(--text-muted); font-size: var(--text-xs);
}
.divider::before, .divider::after {
  content: ''; flex: 1; height: 1px; background: var(--border-subtle);
}

.email-form { display: flex; flex-direction: column; gap: var(--space-3); }
.form-input {
  padding: var(--space-3); background: var(--bg-secondary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm);
}
.form-input:focus { border-color: var(--accent-blue); }
.form-input::placeholder { color: var(--text-muted); }

/* Username */
.username-field { display: flex; flex-direction: column; gap: 5px; }

.username-input-wrap {
  display: flex; align-items: center;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 0 10px;
  gap: 4px;
}
.username-input-wrap:focus-within { border-color: var(--accent-blue); }
.username-input-wrap--ok { border-color: rgba(91,189,114,0.5); }

.username-at { color: var(--text-muted); font-size: var(--text-sm); user-select: none; }

.username-input {
  flex: 1; background: none; border: none;
  color: var(--text-primary); font-size: var(--text-sm);
  padding: 10px 0; font-family: monospace; letter-spacing: 0.02em;
}

.username-status { font-size: var(--text-sm); font-weight: 700; flex-shrink: 0; color: var(--text-muted); }
.username-status--ok { color: var(--power-at-will); }
.username-status--taken { color: var(--accent-red); }

.username-hint { font-size: var(--text-2xs); color: var(--text-muted); }
.username-hint--error { color: var(--accent-red); }
.username-hint--ok { color: var(--power-at-will); }

.form-error { color: #ef4444; font-size: var(--text-xs); }
.form-success { color: #22c55e; font-size: var(--text-xs); }

.submit-btn {
  padding: var(--space-3); background: var(--accent-blue); border: none;
  border-radius: var(--border-radius); color: white;
  font-size: var(--text-sm); font-weight: 600; cursor: pointer;
  transition: opacity 0.15s;
}
.submit-btn:hover:not(:disabled) { opacity: 0.9; }
.submit-btn:disabled { opacity: 0.5; cursor: not-allowed; }

.mode-links {
  display: flex; flex-direction: column; align-items: center; gap: var(--space-1);
  margin-top: var(--space-4);
}
.link-btn {
  background: none; border: none; color: var(--accent-blue);
  font-size: var(--text-xs); cursor: pointer; padding: 0;
}
.link-btn:hover { text-decoration: underline; }
</style>
