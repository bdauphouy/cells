"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useRouter } from "next/navigation";
import {
  ChartColumn,
  CircleAlert,
  Film,
  KeyRound,
  LockKeyhole,
  RectangleHorizontal,
  Loader2,
  Pencil,
  SquareKanban,
  Stamp,
  Trash2,
  Upload,
  UserRound,
} from "lucide-react";
import AnalyticsCard from "@/components/admin/AnalyticsCard";
import AccessSection from "@/components/admin/AccessSection";
import AccountSection from "@/components/admin/AccountSection";
import CrmSection from "@/components/admin/crm/CrmSection";
import AdminShell, {
  ReadOnly,
  SectionHeader,
  StatCard,
  type AdminNavItem,
} from "@/components/admin/AdminShell";
import HeroSettingsCard from "@/components/admin/HeroSettingsCard";
import WatermarkSettingsCard from "@/components/admin/WatermarkSettingsCard";
import {
  ADMIN_SECTIONS,
  SECTION_LABELS,
  canEdit,
  canView,
  type AdminSection,
  type Viewer,
} from "@/lib/admin-access";
import type { LibraryVideo } from "@/lib/library";
import { canBurnWatermark, type WatermarkSettings } from "@/lib/watermark";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";

const noopSubscribe = () => () => {};
const PAGE_SIZE = 8;

// The dashboard's sections, plus the owner-only Access section where the
// member's permissions are set, and Account (own password) for everyone.
type SectionId = AdminSection | "access" | "account";
const SECTION_ICONS: Record<SectionId, AdminNavItem<SectionId>["icon"]> = {
  library: Film,
  clients: SquareKanban,
  analytics: ChartColumn,
  hero: UserRound,
  watermark: Stamp,
  access: KeyRound,
  account: LockKeyhole,
};
const EXTRA_LABELS = { access: "Access", account: "Account" } as const;
const subscribeHash = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};
const readHash = () => window.location.hash.slice(1);

// Same rule as the spiral's (see cardSize in SpiralCarousel): anything that
// isn't taller than it is wide gets a landscape card.
const isLandscape = (video: Pick<LibraryVideo, "aspectRatio">) => {
  const [w, h] = video.aspectRatio.split(":").map(Number);
  return w > 0 && h > 0 && w >= h;
};

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

type UploadJob = {
  id: string;
  title: string;
  description: string;
  file: File;
  // Snapshot of the settings at the moment the upload started, so a retry
  // burns the same mark even if the settings changed since. null = no mark.
  watermark: WatermarkSettings | null;
  // Set when the file goes onto an existing entry (a lost video coming back)
  // rather than becoming a new one.
  replaceId?: string;
  // Encoding happens on this device (WebCodecs), then the files go straight
  // to R2, then the library entry is written. Each step has its own bar.
  state: "encoding" | "uploading" | "saving" | "error";
  progress: number;
  error?: string;
};

export default function AdminDashboard({ viewer }: { viewer: Viewer }) {
  const router = useRouter();
  const isOwner = viewer.role === "owner";
  const visible = useMemo<SectionId[]>(() => {
    const ids: SectionId[] = ADMIN_SECTIONS.filter((id) => canView(viewer, id));
    return isOwner ? [...ids, "access", "account"] : [...ids, "account"];
  }, [viewer, isOwner]);
  const libraryVisible = canView(viewer, "library");
  const libraryEditable = canEdit(viewer, "library");
  const [library, setLibrary] = useState<LibraryVideo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [page, setPage] = useState(1);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // Each upload is tracked independently so starting a new one never has to
  // wait on a previous file's encode — uploading and encoding both run in
  // the background behind this list rather than gating the compose form.
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const jobsRef = useRef<UploadJob[]>([]);
  useEffect(() => {
    jobsRef.current = jobs;
  }, [jobs]);
  const [watermark, setWatermark] = useState<WatermarkSettings | null>(null);
  // null = follow the saved default; set once the admin toggles the box for
  // the upload being composed, and reset after it's submitted.
  const [watermarkOverride, setWatermarkOverride] = useState<boolean | null>(
    null,
  );
  // Uploads are encoded on this device, which takes WebCodecs. It only exists
  // in the browser: the server snapshot assumes support so SSR and hydration
  // agree, then the client reads the real value.
  const canEncode = useSyncExternalStore(
    noopSubscribe,
    canBurnWatermark,
    () => true,
  );
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const abortRefs = useRef<Map<string, AbortController>>(new Map());

  const [editingVideo, setEditingVideo] = useState<LibraryVideo | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Only what this account may see is fetched: the proxy would answer 403
  // for the rest. Uploads need the watermark settings even when the Watermark
  // section itself is hidden.
  const needsWatermark = canView(viewer, "watermark") || libraryEditable;
  useEffect(() => {
    if (needsWatermark) {
      (async () => {
        const res = await fetch("/api/admin/watermark");
        if (res.ok) setWatermark((await res.json()).settings);
      })();
    }
    if (libraryVisible) {
      (async () => {
        const libRes = await fetch("/api/admin/videos");
        const { library } = await libRes.json();
        setLibrary(library);
        setLoaded(true);
      })();
    }
    const aborts = abortRefs.current;
    return () => {
      aborts.forEach((c) => c.abort());
    };
  }, [needsWatermark, libraryVisible]);

  const watermarkAvailable = canEncode && !!watermark?.logo;
  const applyWatermark =
    watermarkAvailable && (watermarkOverride ?? !!watermark?.enabled);

  const sortedLibrary = useMemo(
    () => [...library].sort((a, b) => b.createdAt - a.createdAt),
    [library],
  );
  const pageCount = Math.max(1, Math.ceil(sortedLibrary.length / PAGE_SIZE));
  // Derived rather than synced via effect: a delete can shrink pageCount
  // below whatever page the admin was on, so clamp at read time instead.
  const currentPage = Math.min(page, pageCount);
  const pageItems = sortedLibrary.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  const updateJob = useCallback(
    (
      id: string,
      patch: Partial<UploadJob> | ((j: UploadJob) => Partial<UploadJob>),
    ) => {
      setJobs((prev) =>
        prev.map((j) =>
          j.id === id
            ? { ...j, ...(typeof patch === "function" ? patch(j) : patch) }
            : j,
        ),
      );
    },
    [],
  );

  const removeJob = useCallback((id: string) => {
    abortRefs.current.get(id)?.abort();
    abortRefs.current.delete(id);
    setJobs((prev) => prev.filter((j) => j.id !== id));
  }, []);

  // Each call adds its own job and returns immediately, so the compose form
  // is free the moment this fires — a new upload can start while this one is
  // still encoding or uploading in the background.
  const startUpload = useCallback(
    async (
      original: File,
      jobTitle: string,
      jobDescription: string,
      jobWatermark: WatermarkSettings | null,
      replaceId?: string,
    ) => {
      const id =
        typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;
      setJobs((prev) => [
        ...prev,
        {
          id,
          title: jobTitle,
          description: jobDescription,
          file: original,
          watermark: jobWatermark,
          replaceId,
          state: "encoding",
          progress: 0,
        },
      ]);
      const controller = new AbortController();
      abortRefs.current.set(id, controller);
      const { signal } = controller;
      const onProgress = (fraction: number) => {
        const pct = Math.round(fraction * 100);
        updateJob(id, (j) => ({ progress: Math.max(j.progress, pct) }));
      };

      let storageId: string | undefined;
      try {
        // Loaded on demand: the encoder library is only needed here.
        const [{ encodeVideo, loadWatermarkLogo }, { uploadVideoFiles }] =
          await Promise.all([
            import("@/lib/encode-video"),
            import("@/lib/upload-video"),
          ]);

        const logo = jobWatermark?.logo
          ? await loadWatermarkLogo(jobWatermark.logo.url)
          : null;
        let encoded;
        try {
          encoded = await encodeVideo(
            original,
            jobWatermark && logo ? { settings: jobWatermark, logo } : null,
            { signal, onProgress },
          );
        } finally {
          logo?.close();
        }
        if (signal.aborted) return;

        updateJob(id, { state: "uploading", progress: 0 });
        storageId = await uploadVideoFiles(encoded.files, { signal, onProgress });

        updateJob(id, { state: "saving", progress: 100 });
        const res = await fetch(
          replaceId ? `/api/admin/videos/${replaceId}` : "/api/admin/videos",
          {
            method: replaceId ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: jobTitle,
              description: jobDescription || undefined,
              aspectRatio: encoded.aspectRatio,
              storageId,
            }),
            signal,
          },
        );
        if (!res.ok) throw new Error("Couldn't save the video to the library.");
        const { video } = (await res.json()) as { video: LibraryVideo };
        if (replaceId) {
          setLibrary((prev) => prev.map((v) => (v.id === video.id ? video : v)));
        } else {
          setLibrary((prev) => [...prev, video]);
          setPage(1);
        }
        storageId = undefined; // saved: nothing to clean up any more
        removeJob(id);
      } catch (err) {
        // Whatever reached R2 for an upload that won't be saved goes.
        const orphan =
          storageId ??
          (err && typeof err === "object" && "storageId" in err
            ? (err.storageId as string | undefined)
            : undefined);
        if (orphan) {
          void fetch(`/api/admin/upload?storageId=${orphan}`, {
            method: "DELETE",
          }).catch(() => {});
        }
        // Cancelled: the job is already gone from the list.
        if (signal.aborted) return;
        console.error("Upload failed", err);
        updateJob(id, {
          state: "error",
          error: err instanceof Error ? err.message : "Upload failed.",
        });
      } finally {
        abortRefs.current.delete(id);
      }
    },
    [updateJob, removeJob],
  );

  const retryJob = useCallback(
    (id: string) => {
      const job = jobsRef.current.find((j) => j.id === id);
      if (!job) return;
      removeJob(id);
      void startUpload(
        job.file,
        job.title,
        job.description,
        job.watermark,
        job.replaceId,
      );
    },
    [removeJob, startUpload],
  );

  // A re-upload onto a lost entry keeps its title and description, and takes
  // the saved watermark default — there's no compose form for it.
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const [replaceTarget, setReplaceTarget] = useState<LibraryVideo | null>(null);
  const reuploadInto = (video: LibraryVideo) => {
    setReplaceTarget(video);
    replaceInputRef.current?.click();
  };
  const replacing = useMemo(
    () => new Set(jobs.filter((j) => j.state !== "error").map((j) => j.replaceId)),
    [jobs],
  );

  // The two ways a file arrives — dropped on the zone or picked through the
  // hidden input — do the same thing with it, including clearing the fields
  // the job just took its title and description from.
  const submitFile = (file: File) => {
    void startUpload(
      file,
      title.trim(),
      description.trim(),
      applyWatermark ? watermark : null,
    );
    setTitle("");
    setDescription("");
    setWatermarkOverride(null);
  };

  const deleteVideo = async (id: string) => {
    await fetch(`/api/admin/videos/${id}`, { method: "DELETE" });
    setLibrary((prev) => prev.filter((v) => v.id !== id));
  };

  const openEdit = (video: LibraryVideo) => {
    setEditingVideo(video);
    setEditTitle(video.title);
    setEditDescription(video.description ?? "");
    setEditError(null);
  };

  const saveEdit = async () => {
    if (!editingVideo || !editTitle.trim()) return;
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await fetch(`/api/admin/videos/${editingVideo.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle.trim(),
          description: editDescription.trim(),
        }),
      });
      if (!res.ok) {
        setEditError("Couldn't save changes.");
        return;
      }
      const { video } = await res.json();
      setLibrary((prev) => prev.map((v) => (v.id === video.id ? video : v)));
      setEditingVideo(null);
    } finally {
      setEditSaving(false);
    }
  };

  const logout = async () => {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/admin/login");
  };

  const hash = useSyncExternalStore(subscribeHash, readHash, () => "");
  // An unknown or hidden hash falls back to the first section this account
  // can open (Account at worst, which is always there).
  const section: SectionId = visible.includes(hash as SectionId)
    ? (hash as SectionId)
    : visible[0];

  const activeJobs = jobs.filter((j) => j.state !== "error").length;
  const nav: AdminNavItem<SectionId>[] = visible.map((id) => ({
    id,
    label: id === "access" || id === "account" ? EXTRA_LABELS[id] : SECTION_LABELS[id],
    icon: SECTION_ICONS[id],
    badge: id === "library" ? activeJobs : undefined,
  }));

  const landscapeCount = library.filter(isLandscape).length;
  const lostCount = library.filter((v) => v.lost).length;
  const watermarkStatus = !watermark
    ? "—"
    : !watermark.logo
      ? "No logo"
      : watermark.enabled
        ? "On"
        : "Off";

  return (
    <AdminShell
      nav={nav}
      active={section}
      onLogout={logout}
      account={viewer.email}
      wide={section === "clients"}
    >
      {/* Every section stays mounted and is only hidden, so uploads keep
          running and unsaved drafts survive switching between them. */}
      {libraryVisible && (
        <section hidden={section !== "library"}>
          <ReadOnly readOnly={!libraryEditable}>
            <SectionHeader
              title="Library"
              description="The site's spiral plays this whole library in upload order and loops round it, so no video repeats until every other one has been shown. Vertical and horizontal videos can be mixed freely."
            />

            {lostCount > 0 && (
              <Alert className="mb-6">
                <CircleAlert />
                <AlertDescription>
                  {lostCount === 1 ? "1 video was" : `${lostCount} videos were`} lost
                  when Livepeer Studio, the previous video host, shut down. They’re
                  hidden from the site until you re-upload their files from the list
                  below — title, description and place in the order are kept.
                </AlertDescription>
              </Alert>
            )}
            {libraryEditable && (
              <input
                ref={replaceInputRef}
                type="file"
                accept="video/*"
                hidden
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || !replaceTarget) return;
                  void startUpload(
                    file,
                    replaceTarget.title,
                    replaceTarget.description ?? "",
                    watermarkAvailable && watermark?.enabled ? watermark : null,
                    replaceTarget.id,
                  );
                  setReplaceTarget(null);
                }}
              />
            )}

            <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Videos"
                icon={Film}
                value={loaded ? library.length : <Skeleton className="h-8 w-10" />}
                hint={lostCount ? `${lostCount} to re-upload` : undefined}
              />
              <StatCard
                label="In progress"
                icon={Loader2}
                value={activeJobs}
                hint={activeJobs ? "Keep this tab open" : "Nothing uploading"}
              />
              <StatCard
                label="Horizontal"
                icon={RectangleHorizontal}
                value={loaded ? landscapeCount : <Skeleton className="h-8 w-10" />}
                hint={loaded ? `${library.length - landscapeCount} vertical` : undefined}
              />
              <StatCard
                label="Watermark"
                icon={Stamp}
                value={watermarkStatus}
                hint={
                  canView(viewer, "watermark") && (
                    <a
                      href="#watermark"
                      className="underline-offset-2 hover:text-foreground hover:underline"
                    >
                      Settings
                    </a>
                  )
                }
              />
            </div>

            <div
              className={cn(
                "grid items-start gap-4",
                libraryEditable && "lg:grid-cols-[minmax(0,1fr)_20rem]",
              )}
            >
              {libraryEditable && (
                <Card className="lg:sticky lg:top-10 lg:order-2">
                  <CardHeader>
                    <CardTitle>Upload a video</CardTitle>
                    <CardDescription>
                      Uploads run in the background — start as many as you like.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <div className="grid gap-3">
                      <div className="grid gap-1.5">
                        <Label htmlFor="title">Title</Label>
                        <Input
                          id="title"
                          value={title}
                          onChange={(e) => setTitle(e.target.value)}
                          placeholder="Required"
                        />
                      </div>
                      <div className="grid gap-1.5">
                        <Label htmlFor="description">Description</Label>
                        <Textarea
                          id="description"
                          value={description}
                          onChange={(e) => setDescription(e.target.value)}
                          placeholder="Optional"
                          className="min-h-16"
                        />
                      </div>

                      <label
                        className={`flex items-start gap-2 text-sm ${
                          watermarkAvailable ? "" : "text-muted-foreground"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={applyWatermark}
                          disabled={!watermarkAvailable}
                          onChange={(e) => setWatermarkOverride(e.target.checked)}
                          className="mt-0.5 accent-foreground"
                        />
                        <span className="grid gap-0.5">
                          Add watermark
                          {!canEncode ? (
                            <span className="text-xs text-muted-foreground">
                              Not supported in this browser
                            </span>
                          ) : (
                            !watermark?.logo && (
                              <span className="text-xs text-muted-foreground">
                                Upload a logo in{" "}
                                <a
                                  href="#watermark"
                                  className="underline underline-offset-2 hover:text-foreground"
                                >
                                  Watermark
                                </a>{" "}
                                first
                              </span>
                            )
                          )}
                        </span>
                      </label>

                      {/* Uploads and encodes run in the background per job, so this
                          stays available the whole time — starting one never waits
                          on another. */}
                      {!canEncode ? (
                        <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/50 p-4 text-center text-xs text-muted-foreground">
                          <CircleAlert className="size-5" />
                          This browser can’t encode video. Use a recent Chrome,
                          Edge or Safari to upload.
                        </div>
                      ) : title.trim() ? (
                        <div
                          onDragOver={(e) => {
                            e.preventDefault();
                            setDragging(true);
                          }}
                          onDragLeave={() => setDragging(false)}
                          onDrop={(e) => {
                            e.preventDefault();
                            setDragging(false);
                            const file = e.dataTransfer.files[0];
                            if (file) submitFile(file);
                          }}
                          className={`flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border border-dashed p-4 text-center transition-colors ${
                            dragging
                              ? "border-primary bg-muted"
                              : "border-border bg-muted/50"
                          }`}
                        >
                          <Upload className="size-5 text-muted-foreground" />
                          <span className="text-xs text-muted-foreground">
                            Drag a video file here, or
                          </span>
                          <Button
                            size="sm"
                            onClick={() => fileInputRef.current?.click()}
                          >
                            Choose a file
                          </Button>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept="video/*"
                            hidden
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              // Reset so re-picking the same file still fires change.
                              e.target.value = "";
                              if (file) submitFile(file);
                            }}
                          />
                        </div>
                      ) : (
                        <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-border bg-muted/50 p-4 text-center text-xs text-muted-foreground">
                          <Upload className="size-5" />
                          Enter a title to enable upload
                        </div>
                      )}

                      {/* Every job stays here from encode to save; it joins the
                          list on the left only once it plays. */}
                      {jobs.map((job) => (
                          <div
                            key={job.id}
                            className="grid gap-2 rounded-lg border border-border p-3"
                          >
                            {job.state === "error" ? (
                              <>
                                <p className="flex items-start gap-2 text-sm text-destructive">
                                  <CircleAlert className="mt-0.5 size-4 shrink-0" />
                                  <span className="min-w-0">
                                    {job.error ?? "Something went wrong."}{" "}
                                    <span className="text-muted-foreground">
                                      ({job.title})
                                    </span>
                                  </span>
                                </p>
                                <div className="flex gap-2">
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => retryJob(job.id)}
                                  >
                                    Try again
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={() => removeJob(job.id)}
                                  >
                                    Dismiss
                                  </Button>
                                </div>
                              </>
                            ) : (
                              <>
                                <p className="flex justify-between gap-2 text-sm">
                                  <span className="min-w-0 truncate">
                                    {job.replaceId && (
                                      <span className="text-muted-foreground">
                                        Re-upload ·{" "}
                                      </span>
                                    )}
                                    {job.title}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-muted-foreground">
                                    {Math.round(job.progress)}%
                                  </span>
                                </p>
                                <Progress value={job.progress} />
                                <p className="flex justify-between gap-2 text-xs text-muted-foreground">
                                  {job.state === "encoding"
                                    ? job.watermark
                                      ? "Encoding with watermark…"
                                      : "Encoding…"
                                    : job.state === "uploading"
                                      ? "Uploading…"
                                      : "Saving…"}
                                  {job.state !== "saving" && (
                                    <button
                                      type="button"
                                      onClick={() => removeJob(job.id)}
                                      className="underline underline-offset-2 hover:text-foreground"
                                    >
                                      Cancel
                                    </button>
                                  )}
                                </p>
                                {job.state === "encoding" && (
                                  <p className="text-xs text-muted-foreground">
                                    Keep this tab open — the video is encoded on
                                    this device before the upload starts.
                                  </p>
                                )}
                              </>
                            )}
                          </div>
                        ))}
                    </div>
                  </CardContent>
                </Card>
              )}

              <Card className="lg:order-1">
                <CardHeader className="border-b">
                  <CardTitle>Videos</CardTitle>
                  <CardDescription>Newest first.</CardDescription>
                </CardHeader>
                <CardContent className="px-0">
                  {!loaded ? (
                    <div className="grid gap-3 px-4">
                      {Array.from({ length: 3 }).map((_, i) => (
                        <div key={i} className="flex items-center gap-3">
                          <Skeleton className="h-14 w-9 rounded-md" />
                          <div className="grid flex-1 gap-1.5">
                            <Skeleton className="h-4 w-40" />
                            <Skeleton className="h-3 w-24" />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : sortedLibrary.length === 0 ? (
                    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-sm text-muted-foreground">
                      <Film className="size-6" />
                      No videos uploaded yet.
                    </div>
                  ) : (
                    <div className="-mt-(--card-spacing) divide-y divide-border">
                      {pageItems.map((video) => (
                        <div
                          key={video.id}
                          className="group flex items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/40"
                        >
                          {/* A fixed square slot, so rows line up whichever way
                              round the thumbnail is. */}
                          <div className="flex size-14 shrink-0 items-center justify-center">
                            {video.lost ? (
                              <div
                                className={`${isLandscape(video) ? "h-9 w-14" : "h-14 w-9"} flex items-center justify-center rounded-md bg-destructive/10 text-destructive ring-1 ring-destructive/20`}
                              >
                                <CircleAlert className="size-4" />
                              </div>
                            ) : video.posterUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={video.posterUrl}
                                alt=""
                                className={`${isLandscape(video) ? "h-9 w-14" : "h-14 w-9"} rounded-md object-cover ring-1 ring-foreground/10`}
                              />
                            ) : (
                              <div
                                className={`${isLandscape(video) ? "h-9 w-14" : "h-14 w-9"} rounded-md bg-muted ring-1 ring-foreground/10`}
                              />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">
                              {video.title}
                            </p>
                            {video.description && (
                              <p className="truncate text-xs text-muted-foreground">
                                {video.description}
                              </p>
                            )}
                            {video.lost && (
                              <p className="truncate text-xs text-destructive">
                                File lost — hidden from the site until re-uploaded
                              </p>
                            )}
                            <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                              <span>{dateFormat.format(video.createdAt)}</span>
                              <span className="rounded bg-muted px-1 text-[0.65rem] tabular-nums">
                                {video.aspectRatio}
                              </span>
                            </p>
                          </div>
                          {libraryEditable && (
                            <>
                              {video.lost && (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={!canEncode || replacing.has(video.id)}
                                  onClick={() => reuploadInto(video)}
                                >
                                  {replacing.has(video.id) ? (
                                    <Loader2 className="animate-spin" />
                                  ) : (
                                    <Upload />
                                  )}
                                  Re-upload
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Edit “${video.title}”`}
                                onClick={() => openEdit(video)}
                              >
                                <Pencil />
                              </Button>
                              <AlertDialog>
                                <AlertDialogTrigger
                                  render={
                                    <Button
                                      variant="ghost"
                                      size="icon-sm"
                                      aria-label={`Delete “${video.title}”`}
                                      className="hover:text-destructive"
                                    />
                                  }
                                >
                                  <Trash2 />
                                </AlertDialogTrigger>
                                <AlertDialogContent>
                                  <AlertDialogHeader>
                                    <AlertDialogTitle>
                                      Delete this video?
                                    </AlertDialogTitle>
                                    <AlertDialogDescription>
                                      “{video.title}” will be removed from the library
                                      and its files deleted from storage. This can’t be
                                      undone.
                                    </AlertDialogDescription>
                                  </AlertDialogHeader>
                                  <AlertDialogFooter>
                                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                                    <AlertDialogAction
                                      variant="destructive"
                                      onClick={() => deleteVideo(video.id)}
                                    >
                                      Delete
                                    </AlertDialogAction>
                                  </AlertDialogFooter>
                                </AlertDialogContent>
                              </AlertDialog>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
                {pageCount > 1 && (
                  <div className="flex items-center justify-between gap-3 border-t px-4 py-3">
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {(currentPage - 1) * PAGE_SIZE + 1}–
                      {Math.min(currentPage * PAGE_SIZE, sortedLibrary.length)} of{" "}
                      {sortedLibrary.length}
                    </span>
                    <Pagination className="mx-0 w-auto">
                      <PaginationContent>
                        <PaginationItem>
                          <PaginationPrevious
                            size="sm"
                            onClick={(e) => {
                              e.preventDefault();
                              setPage((p) => Math.max(1, p - 1));
                            }}
                            aria-disabled={currentPage === 1}
                            className={
                              currentPage === 1
                                ? "pointer-events-none opacity-50"
                                : undefined
                            }
                          />
                        </PaginationItem>
                        {Array.from({ length: pageCount }).map((_, i) => (
                          <PaginationItem key={i}>
                            <PaginationLink
                              size="icon-sm"
                              isActive={currentPage === i + 1}
                              onClick={(e) => {
                                e.preventDefault();
                                setPage(i + 1);
                              }}
                            >
                              {i + 1}
                            </PaginationLink>
                          </PaginationItem>
                        ))}
                        <PaginationItem>
                          <PaginationNext
                            size="sm"
                            onClick={(e) => {
                              e.preventDefault();
                              setPage((p) => Math.min(pageCount, p + 1));
                            }}
                            aria-disabled={currentPage === pageCount}
                            className={
                              currentPage === pageCount
                                ? "pointer-events-none opacity-50"
                                : undefined
                            }
                          />
                        </PaginationItem>
                      </PaginationContent>
                    </Pagination>
                  </div>
                )}
              </Card>
            </div>
          </ReadOnly>
        </section>
      )}

      {canView(viewer, "clients") && (
        <section hidden={section !== "clients"}>
          <CrmSection
            active={section === "clients"}
            readOnly={!canEdit(viewer, "clients")}
          />
        </section>
      )}

      {canView(viewer, "analytics") && (
        <section hidden={section !== "analytics"}>
          <AnalyticsCard active={section === "analytics"} />
        </section>
      )}

      {canView(viewer, "hero") && (
        <section hidden={section !== "hero"}>
          <ReadOnly readOnly={!canEdit(viewer, "hero")}>
            <HeroSettingsCard />
          </ReadOnly>
        </section>
      )}

      {canView(viewer, "watermark") && (
        <section hidden={section !== "watermark"}>
          <ReadOnly readOnly={!canEdit(viewer, "watermark")}>
            {watermark ? (
              <WatermarkSettingsCard settings={watermark} onChange={setWatermark} />
            ) : (
              <>
                <SectionHeader title="Watermark" />
                <div className="grid gap-4 lg:grid-cols-2">
                  <Skeleton className="h-64 rounded-xl" />
                  <Skeleton className="h-64 rounded-xl" />
                </div>
              </>
            )}
          </ReadOnly>
        </section>
      )}

      {isOwner && (
        <section hidden={section !== "access"}>
          <AccessSection active={section === "access"} />
        </section>
      )}

      <section hidden={section !== "account"}>
        <AccountSection email={viewer.email} />
      </section>

      <Dialog
        open={!!editingVideo}
        onOpenChange={(open) => !open && setEditingVideo(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit video</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="edit-title">Title</Label>
              <Input
                id="edit-title"
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                placeholder="Required"
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="edit-description">Description</Label>
              <Textarea
                id="edit-description"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                placeholder="Optional"
                className="min-h-16"
              />
            </div>
            {editError && (
              <Alert variant="destructive">
                <AlertDescription>{editError}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditingVideo(null)}>
              Cancel
            </Button>
            <Button
              onClick={saveEdit}
              disabled={!editTitle.trim() || editSaving}
            >
              {editSaving ? "Saving…" : "Save"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AdminShell>
  );
}
