import { useForm } from "react-hook-form";
import { useAddIncidentComment } from "../../features/incidents.api";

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
  const addedComment = useAddIncidentComment(incidentId);
  const {
    register,
    handleSubmit,
    formState: { errors},
  } = useForm<AddCommentFormValues>({
      defaultValues: {
          title: "",
          body: ""
      }
  });

  const onSubmit = (values: AddCommentFormValues) => {
    if (addedComment.isPending) return;

    addedComment.mutate(
      {
            title: values.title.trim() || undefined,
          body: values.body.trim()
      },
      { onSuccess: onClose },
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md space-y-4 rounded-lg bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Add a Comment</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-gray-600"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">
              Title (optional)
            </label>
            <input
              type="text"
              {...register("title")}
              placeholder="e.g. Database connection pool saturated"
              className="w-full rounded border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-gray-700">
              Comment *
            </label>
            <textarea
              rows={5}
              {...register("body", {
                validate: (v) => v.trim().length > 0 || "Body is required",
              })}
              placeholder="Enter the details"
              className="w-full rounded border bg-white px-3 py-2 text-sm"
            />
            {errors.body && (
              <p className="mt-1 text-xs text-red-600">{errors.body.message}</p>
            )}
          </div>

          {addedComment.isError && (
            <p className="rounded bg-red-50 p-2 text-xs text-red-700">
              {addedComment.error.message}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded border px-3 py-1.5 text-sm hover:bg-gray-50">
              Cancel
            </button>
            <button
              type="submit"
              disabled={addedComment.isPending}
              className="rounded bg-blue-600 x-4 py-1.5 text-sm font-medium text-white disabled:opacity-50"
            >
              {addedComment.isPending ? "Posting..." : "Post Comment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddCommentModal;
