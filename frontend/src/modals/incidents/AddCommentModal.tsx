import { useForm } from "react-hook-form";
import { useAddIncidentComment } from "../../features/incidents.api";
import { ErrorBanner, ModalShell } from "../../components/ui/Primitives";

interface AddCommentFormValues {
  title: string;
  body: string;
}

const AddCommentModal = ({
  incidentId,
  onClose,
}: {
  incidentId: string;
  onClose: () => void;
}) => {
  const addComment = useAddIncidentComment(incidentId);
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<AddCommentFormValues>({
    defaultValues: { title: "", body: "" },
  });

  const onSubmit = (values: AddCommentFormValues) => {
    if (addComment.isPending) return;
    addComment.mutate(
      {
        title: values.title.trim() || undefined,
        body: values.body.trim(),
      },
      { onSuccess: onClose },
    );
  };

  return (
    <ModalShell
      title="Add Incident Comment"
      subtitle="Recorded permanently in the incident activity timeline (I10)."
      onClose={onClose}
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div>
          <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
            Title (optional)
          </label>
          <input
            type="text"
            maxLength={200}
            {...register("title")}
            placeholder="e.g. Database connection pool saturated"
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
            Details *
          </label>
          <textarea
            rows={5}
            {...register("body", {
              validate: (v) =>
                v.trim().length > 0 || "Comment body is required",
            })}
            placeholder="Record findings, actions taken, or handoff context..."
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-950 dark:text-gray-100"
          />
          {errors.body && (
            <p className="mt-1 text-xs text-red-600 dark:text-red-400">
              {errors.body.message}
            </p>
          )}
        </div>

        {addComment.isError && (
          <ErrorBanner error={addComment.error} title="Failed to post comment" />
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-300 px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={addComment.isPending}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 dark:bg-emerald-500 dark:text-gray-950 dark:hover:bg-emerald-400"
          >
            {addComment.isPending ? "Posting…" : "Post Comment"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
};

export default AddCommentModal;
