// Skeleton placeholder hiển thị trong khi tree đang fetch.
export function CategorySidebarSkeleton() {
    return (
        <div className="space-y-2 p-2">
            {Array.from({ length: 5 }).map((_, i) => (
                <div
                    key={i}
                    className="h-7 bg-muted rounded animate-pulse"
                    style={{ width: `${70 + (i % 3) * 10}%` }}
                />
            ))}
        </div>
    );
}
