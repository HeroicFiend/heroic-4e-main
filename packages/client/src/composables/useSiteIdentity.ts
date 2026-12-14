/**
 * "Is this the site owner?" for the page: reads meta/site once per page load (utils/siteIdentity.ts says what the
 * document holds) and answers for whoever is signed in. Display only — firestore.rules and the API's admin routes
 * read the same document and stay the authority.
 */
import { computed, ref } from 'vue';
import { doc, getDoc } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import { useAuthStore } from '../stores/auth.js';
import { NO_SITE_IDENTITY, isQaViewerUid, isSiteOwnerUid, parseSiteIdentity, type SiteIdentity } from '../utils/siteIdentity.js';

const identity = ref<SiteIdentity | null>(null);
let pending: Promise<void> | null = null;

function loadSiteIdentity(): Promise<void> {
  if (!pending) {
    try {
      pending = getDoc(doc(getDb(), 'meta', 'site'))
        .then((snap) => { identity.value = parseSiteIdentity(snap.exists() ? snap.data() : null); })
        .catch(() => {
          // Unreadable (offline): nobody is the owner, and the next page that asks tries again.
          identity.value = NO_SITE_IDENTITY;
          pending = null;
        });
    } catch {
      // No database here at all (a copy of the site running without Firebase): getDb() throws at once. Nobody is
      // the owner, and the page that asked carries on.
      identity.value = NO_SITE_IDENTITY;
      return Promise.resolve();
    }
  }
  return pending;
}

export function useSiteIdentity() {
  const auth = useAuthStore();
  void loadSiteIdentity();
  const uid = computed(() => auth.currentUser?.uid ?? null);
  return {
    isSiteOwner: computed(() => isSiteOwnerUid(identity.value, uid.value)),
    isQaViewer: computed(() => isQaViewerUid(identity.value, uid.value)),
    /** True once meta/site has been read (or found unreadable). */
    loaded: computed(() => identity.value !== null),
  };
}
