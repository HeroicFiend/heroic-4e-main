import { ref, computed } from 'vue';

export interface TutorialStepDef {
  title: string;
  text: string;
  /** CSS selector for the element to spotlight. Optional — omit for a centred card. */
  selector?: string;
  /** Where to place the step card relative to the spotlight. Defaults to 'bottom'. */
  position?: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

export interface TutorialDef {
  id: string;
  name: string;
  steps: TutorialStepDef[];
}

const STORAGE_KEY = 'heroic4e_tutorials_done';

function getCompleted(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return new Set<string>(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set<string>();
  }
}

function saveCompleted(set: Set<string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch { /* storage full/blocked (private mode) — tour may re-show next visit */ }
}

// Module-scoped shared state — one tutorial active at a time across the whole app
const activeTutorial = ref<TutorialDef | null>(null);
const stepIndex = ref(0);
const isVisible = ref(false);

export function useTutorial() {
  const currentStep = computed(() =>
    activeTutorial.value?.steps[stepIndex.value] ?? null
  );
  const totalSteps = computed(() => activeTutorial.value?.steps.length ?? 0);
  const isFirstStep = computed(() => stepIndex.value === 0);
  const isLastStep = computed(() => stepIndex.value === totalSteps.value - 1);

  function startTutorial(def: TutorialDef, force = false) {
    if (!force && getCompleted().has(def.id)) return;
    activeTutorial.value = def;
    stepIndex.value = 0;
    isVisible.value = true;
  }

  function nextStep() {
    if (isLastStep.value) {
      _finish();
    } else {
      stepIndex.value++;
    }
  }

  function prevStep() {
    if (!isFirstStep.value) stepIndex.value--;
  }

  function skipTutorial() {
    _finish();
  }

  function _finish() {
    if (activeTutorial.value) {
      const set = getCompleted();
      set.add(activeTutorial.value.id);
      saveCompleted(set);
    }
    isVisible.value = false;
    activeTutorial.value = null;
    stepIndex.value = 0;
  }

  function resetTutorial(id: string) {
    const set = getCompleted();
    set.delete(id);
    saveCompleted(set);
  }

  function isCompleted(id: string): boolean {
    return getCompleted().has(id);
  }

  return {
    activeTutorial,
    currentStep,
    stepIndex,
    totalSteps,
    isVisible,
    isFirstStep,
    isLastStep,
    startTutorial,
    nextStep,
    prevStep,
    skipTutorial,
    resetTutorial,
    isCompleted,
  };
}
