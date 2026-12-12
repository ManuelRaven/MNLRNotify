import {
  useToast as useBootstrapToast,
  type ToastOrchestratorCreateParamBase,
} from "bootstrap-vue-next";

export function useToast() {
  const { create } = useBootstrapToast();

  async function show({ props }: { props: ToastOrchestratorCreateParamBase }) {
    const toast = create({ modelValue: 5000, ...props });
    try {
      await toast.show();
    } finally {
      await toast.destroy();
    }
  }

  return { show };
}
