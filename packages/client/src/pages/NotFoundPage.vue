<template>
  <div class="not-found">
    <div class="nf-die" aria-hidden="true">
      <span class="nf-num">1</span>
    </div>
    <h1>Natural 1 — page not found</h1>
    <p>The page you're looking for doesn't exist, or its link has changed.</p>
    <div class="nf-actions">
      <router-link to="/" class="nf-btn nf-btn--primary">Back to the front page</router-link>
      <router-link to="/compendium" class="nf-btn">Open the Compendium</router-link>
    </div>
  </div>
</template>

<style scoped>
.not-found {
  text-align: center;
  padding: 64px var(--space-4);
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-2);
}
.nf-die {
  width: 72px; height: 72px;
  display: flex; align-items: center; justify-content: center;
  /* d20 silhouette */
  background: var(--bg-secondary, #19191c);
  border: 2px solid var(--accent-gold, #c9a227);
  clip-path: polygon(50% 0%, 93% 25%, 93% 75%, 50% 100%, 7% 75%, 7% 25%);
  margin-bottom: var(--space-2);
}
.nf-num {
  font-size: var(--text-3xl); font-weight: 800;
  color: var(--accent-gold, #c9a227);
  font-family: Georgia, serif;
}
.not-found h1 {
  font-size: var(--text-2xl);
  margin: 0;
  color: var(--text-primary);
}
.not-found p { margin: 0; }
.nf-actions { display: flex; gap: 10px; margin-top: var(--space-4); flex-wrap: wrap; justify-content: center; }
.nf-btn {
  padding: 8px 18px; border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary, #333);
  color: var(--text-primary); text-decoration: none;
  font-size: var(--text-sm); font-weight: 600;
}
.nf-btn:hover { border-color: var(--accent-gold, #c9a227); }
.nf-btn--primary {
  background: var(--accent-gold, #c9a227);
  border-color: var(--accent-gold, #c9a227);
  color: var(--accent-ink);
}
</style>
