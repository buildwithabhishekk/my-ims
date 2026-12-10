import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  keepPreviousData,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { api } from "./api";
import { Upload } from "lucide-react";

export interface PaginatedResponse<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface CursorResponse<T> {
  items: T[];
  nextCursor: string | number | null;
}

interface ResourceConfig {
  endpoint: string;
  entity: string;
  defaultStaleTime?: number;
  defaultGcTime?: number;
}

export function createResource<
  TItem extends { id: string | number },
  TCreateDto = Omit<TItem, "id">,
  TUpdateDto = Partial<TCreateDto>,
  TFilters extends Record<string, unknown> = Record<string, unknown>,
>({ endpoint, entity, defaultStaleTime, defaultGcTime }: ResourceConfig) {
  // 1. CENTRAL KEY FACTORY
  const keys = {
    all: [entity] as const,
    lists: () => [entity, "list"] as const,
    list: (filters?: TFilters) => [entity, "list", filters ?? {}] as const,
    paginated: (page: number, limit: number, filters?: TFilters) =>
      [entity, "paginated", { page, limit, ...(filters ?? {}) }] as const,
    infinite: (limit: number, filters?: TFilters) =>
      [entity, "infinite", { limit, ...(filters ?? {}) }] as const,
    details: () => [entity, "detail"] as const,
    detail: (id: string | number) => [entity, "detail", id] as const,
  };

  // 2. GET LIST (Simple / Filtered)
  function useList(
    filters?: TFilters,
    options?: Omit<UseQueryOptions<TItem[]>, "queryKey" | "queryFn">,
  ) {
    return useQuery({
      queryKey: keys.list(filters),
      queryFn: ({ signal }) =>
        api
          .get<TItem[]>(endpoint, { params: filters, signal })
          .then((res) => res.data),
      staleTime: defaultStaleTime,
      gcTime: defaultGcTime,
      ...options, // Allows overriding staleTime, gcTime, enabled, refetchInterval per call
    });
  }

  // 3. GET ONE (By ID)
  function useOne(
    id: string | number | undefined,
    options?: Omit<UseQueryOptions<TItem>, "queryKey" | "queryFn">,
  ) {
    return useQuery({
      queryKey: keys.detail(id!),
      queryFn: ({ signal }) =>
        api.get<TItem>(`${endpoint}/{$id}`, { signal }).then((res) => res.data),
      enabled: Boolean(id),
      staleTime: defaultStaleTime,
      gcTime: defaultGcTime,
      ...options,
    });
  }

  // 4. GET PAGINATED (Page-based via Axios params + keepPreviousData)
  function usePaginated(
    page: number,
    limit = 20,
    filters?: TFilters,
    options?: Omit<
      UseQueryOptions<PaginatedResponse<TItem>>,
      "queryKey" | "queryFn"
    >,
  ) {
    return useQuery({
      queryKey: keys.paginated(page, limit, filters),
      queryFn: ({ signal }) =>
        api
          .get<PaginatedResponse<TItem>>(endpoint, {
            params: { page, limit, ...filters },
            signal,
          })
          .then((res) => res.data),
      placeholderData: keepPreviousData,
      staleTime: defaultStaleTime,
      gcTime: defaultGcTime,
      ...options,
    });
  }

  // 5. GET INFINITE (Cursor-based via Axios params + useInfiniteQuery)
  function useInfinite(limit = 10, filters?: TFilters) {
    return useInfiniteQuery({
      queryKey: keys.infinite(limit, filters),
      queryFn: ({ pageParam, signal }) =>
        api
          .get<CursorResponse<TItem>>(endpoint, {
            params: { cursor: pageParam, limit, ...filters },
            signal,
          })
          .then((res) => res.data),
      initialPageParam: null as string | number | null,
      getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
      staleTime: defaultStaleTime,
      gcTime: defaultGcTime,
    });
  }

  // 6. POST (Create)
  function useCreate() {
    const qc = useQueryClient();
    return useMutation({
      mutationFn: (payload: TCreateDto) =>
        api.post<TItem>(endpoint, payload).then((res) => res.data),
      onSuccess: () => {
        qc.invalidateQueries({ queryKey: keys.all });
      },
    });
  }

  // 7. PATCH (Partial Update
  function useUpdate() {
    const qc = useQueryClient();
    return useMutation({
      mutationFn: ({
        id,
        payload,
      }: {
        id: string | number;
        payload: TUpdateDto;
      }) =>
        api.patch<TItem>(`${endpoint}/${id}`, payload).then((res) => res.data),
      onSuccess: (updated) => {
        qc.setQueryData(keys.detail(updated.id), updated);
        qc.invalidateQueries({ queryKey: keys.lists() });
        qc.invalidateQueries({ queryKey: [entity, "paginated"] });
        qc.invalidateQueries({ queryKey: [entity, "infinite"] });
      },
    });
  }

  // 8. DELETE (Remove)
  function useDelete() {
    const qc = useQueryClient();
    return useMutation({
      mutationFn: (id: string | number) =>
        api.delete(`${endpoint}/${id}`).then(() => id),
      onSuccess: (deletedId) => {
        qc.removeQueries({ queryKey: keys.detail(deletedId) });
        qc.invalidateQueries({ queryKey: keys.lists() });
        qc.invalidateQueries({ queryKey: [entity, "paginated"] });
        qc.invalidateQueries({ queryKey: [entity, "infinite"] });
      },
    });
  }

  return {
    keys,
    useList,
    useOne,
    usePaginated,
    useInfinite,
    useCreate,
    useUpdate,
    useDelete,
  };
}
