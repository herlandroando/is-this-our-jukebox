<script setup lang="ts">
import type { ToastItem } from "../shared/types.ts";

defineProps<{
  toasts: ToastItem[];
}>();
</script>

<template>
  <div class="toast-stack">
    <transition-group name="toast">
      <div
        v-for="t in toasts"
        :key="t.id"
        class="toast-item glass-panel"
        :class="`toast-${t.type}`"
      >
        <span class="toast-icon">
          <template v-if="t.type === 'success'">✓</template>
          <template v-else-if="t.type === 'warning'">⚠️</template>
          <template v-else-if="t.type === 'error'">✕</template>
          <template v-else>💡</template>
        </span>
        <span class="toast-message">{{ t.message }}</span>
      </div>
    </transition-group>
  </div>
</template>

<style scoped>
.toast-stack {
  position: fixed;
  bottom: 1.5rem;
  right: 1.5rem;
  z-index: 9999;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  pointer-events: none;
  max-width: 380px;
}

@media (max-width: 640px) {
  .toast-stack {
    left: 1rem;
    right: 1rem;
    bottom: 5.5rem;
    max-width: none;
  }
}

.toast-item {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  padding: 0.75rem 1rem;
  border-radius: 10px;
  font-size: 0.85rem;
  font-weight: 600;
  box-shadow: 4px 4px 0px #000000;
  pointer-events: auto;
  background: #11141d;
  border: 1.5px solid rgba(255, 255, 255, 0.2);
}

.toast-icon {
  font-size: 0.9rem;
}

.toast-message {
  line-height: 1.3;
  color: #f4f6fb;
}

.toast-info {
  border-color: #00f0ff;
}

.toast-success {
  border-color: #d4ff00;
  color: #d4ff00;
}

.toast-warning {
  border-color: #ffb800;
  color: #ffb800;
}

.toast-error {
  border-color: #ff3366;
  color: #ff3366;
}

/* Toast transitions */
.toast-enter-active,
.toast-leave-active {
  transition: all 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

.toast-enter-from {
  opacity: 0;
  transform: translateY(16px) scale(0.92);
}

.toast-leave-to {
  opacity: 0;
  transform: translateY(-8px) scale(0.95);
}
</style>
