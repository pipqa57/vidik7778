using System.Globalization;
using MemLab.Core;

namespace MemLab.Data;

/// <summary>
/// Локальная история в SQLite (системная winsqlite3.dll на Windows):
/// проекты, обратная связь по вариантам («смешно / не смешно / слишком шаблонно»)
/// и вручную введённая статистика публикаций. Все пользовательские значения — только
/// через параметры (bind), без конкатенации в SQL.
/// </summary>
public sealed class MemeRepository
{
    private readonly string _dbPath;

    public MemeRepository(string dbPath)
    {
        _dbPath = dbPath ?? throw new ArgumentNullException(nameof(dbPath));
        Initialize();
    }

    public string DatabasePath => _dbPath;

    private void Initialize()
    {
        using var db = new SqliteConnection(_dbPath);
        db.Exec("""
            CREATE TABLE IF NOT EXISTS projects (
                id TEXT PRIMARY KEY,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT '',
                source_kind TEXT NOT NULL,
                local_path TEXT,
                original_name TEXT,
                source_url TEXT,
                pin_id TEXT,
                rights TEXT NOT NULL,
                width INTEGER NOT NULL DEFAULT 0,
                height INTEGER NOT NULL DEFAULT 0,
                file_size INTEGER NOT NULL DEFAULT 0,
                top_text TEXT NOT NULL DEFAULT '',
                bottom_text TEXT NOT NULL DEFAULT '',
                style_tag TEXT NOT NULL DEFAULT '',
                topic_tag TEXT NOT NULL DEFAULT '',
                format TEXT NOT NULL DEFAULT 'Vertical916',
                is_favorite INTEGER NOT NULL DEFAULT 0,
                crop_scale REAL NOT NULL DEFAULT 1,
                crop_off_x REAL NOT NULL DEFAULT 0,
                crop_off_y REAL NOT NULL DEFAULT 0,
                font_scale REAL NOT NULL DEFAULT 1,
                text_color TEXT NOT NULL DEFAULT '#FFFFFF',
                outline INTEGER NOT NULL DEFAULT 1,
                outline_width REAL NOT NULL DEFAULT 1,
                alignment TEXT NOT NULL DEFAULT 'Center',
                analysis_json TEXT
            );
            CREATE TABLE IF NOT EXISTS feedback (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                caption TEXT NOT NULL,
                kind TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS publish_stats (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL,
                views INTEGER NOT NULL DEFAULT 0,
                likes INTEGER NOT NULL DEFAULT 0,
                comments INTEGER NOT NULL DEFAULT 0,
                saves INTEGER NOT NULL DEFAULT 0,
                shares INTEGER NOT NULL DEFAULT 0,
                note TEXT NOT NULL DEFAULT '',
                recorded_at TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_feedback_project ON feedback(project_id);
            CREATE INDEX IF NOT EXISTS idx_stats_project ON publish_stats(project_id);
            """);
    }

    private static string Fmt(DateTimeOffset value) =>
        value.ToUniversalTime().ToString("o", CultureInfo.InvariantCulture);

    private static DateTimeOffset ParseDate(string? text)
    {
        if (string.IsNullOrWhiteSpace(text)) return DateTimeOffset.UtcNow;
        return DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture,
            DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var value)
            ? value : DateTimeOffset.UtcNow;
    }

    public void UpsertProject(MemeProject project)
    {
        ArgumentNullException.ThrowIfNull(project);
        project.Touch();
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare("""
            INSERT INTO projects (
                id, created_at, updated_at, title, source_kind, local_path, original_name,
                source_url, pin_id, rights, width, height, file_size,
                top_text, bottom_text, style_tag, topic_tag, format, is_favorite,
                crop_scale, crop_off_x, crop_off_y, font_scale, text_color,
                outline, outline_width, alignment, analysis_json)
            VALUES (
                @id, @created, @updated, @title, @kind, @local, @orig,
                @url, @pin, @rights, @w, @h, @size,
                @top, @bottom, @style, @topic, @format, @fav,
                @cs, @cox, @coy, @fs, @color, @outline, @ow, @align, @analysis)
            ON CONFLICT(id) DO UPDATE SET
                updated_at = excluded.updated_at, title = excluded.title,
                source_kind = excluded.source_kind, local_path = excluded.local_path,
                original_name = excluded.original_name, source_url = excluded.source_url,
                pin_id = excluded.pin_id, rights = excluded.rights,
                width = excluded.width, height = excluded.height, file_size = excluded.file_size,
                top_text = excluded.top_text, bottom_text = excluded.bottom_text,
                style_tag = excluded.style_tag, topic_tag = excluded.topic_tag,
                format = excluded.format, is_favorite = excluded.is_favorite,
                crop_scale = excluded.crop_scale, crop_off_x = excluded.crop_off_x,
                crop_off_y = excluded.crop_off_y, font_scale = excluded.font_scale,
                text_color = excluded.text_color, outline = excluded.outline,
                outline_width = excluded.outline_width, alignment = excluded.alignment,
                analysis_json = excluded.analysis_json
            """);

        var s = project.Source;
        stmt.BindText(1, project.Id);
        stmt.BindText(2, Fmt(project.CreatedAt));
        stmt.BindText(3, Fmt(project.UpdatedAt));
        stmt.BindText(4, project.Title);
        stmt.BindText(5, s.Kind.ToString());
        stmt.BindText(6, s.LocalPath);
        stmt.BindText(7, s.OriginalFileName);
        stmt.BindText(8, s.SourceUrl);
        stmt.BindText(9, s.PinId);
        stmt.BindText(10, s.Rights.ToString());
        stmt.BindInt64(11, s.Width);
        stmt.BindInt64(12, s.Height);
        stmt.BindInt64(13, s.FileSizeBytes);
        stmt.BindText(14, project.TopText);
        stmt.BindText(15, project.BottomText);
        stmt.BindText(16, project.StyleTag);
        stmt.BindText(17, project.TopicTag);
        stmt.BindText(18, project.Format.ToString());
        stmt.BindInt64(19, project.IsFavorite ? 1 : 0);
        stmt.BindDouble(20, project.CropScale);
        stmt.BindDouble(21, project.CropOffsetX);
        stmt.BindDouble(22, project.CropOffsetY);
        stmt.BindDouble(23, project.FontScale);
        stmt.BindText(24, project.TextColorHex);
        stmt.BindInt64(25, project.OutlineEnabled ? 1 : 0);
        stmt.BindDouble(26, project.OutlineWidth);
        stmt.BindText(27, project.TextAlignment);
        stmt.BindText(28, project.AnalysisJson);
        stmt.Step();
    }

    public IReadOnlyList<MemeProject> GetProjects(bool favoritesOnly = false)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare(
            "SELECT * FROM projects" + (favoritesOnly ? " WHERE is_favorite = 1" : "") +
            " ORDER BY updated_at DESC");
        var list = new List<MemeProject>();
        while (stmt.Step()) list.Add(ReadProject(stmt));
        return list;
    }

    public MemeProject? GetProject(string id)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare("SELECT * FROM projects WHERE id = @id");
        stmt.BindText(1, id);
        return stmt.Step() ? ReadProject(stmt) : null;
    }

    public void DeleteProject(string id)
    {
        using var db = new SqliteConnection(_dbPath);
        DeleteByProject(db, "DELETE FROM feedback WHERE project_id = @pid", id);
        DeleteByProject(db, "DELETE FROM publish_stats WHERE project_id = @pid", id);
        DeleteByProject(db, "DELETE FROM projects WHERE id = @pid", id);
    }

    private static void DeleteByProject(SqliteConnection db, string sql, string id)
    {
        using var stmt = db.Prepare(sql);
        stmt.BindText(1, id);
        stmt.Step();
    }

    public void SetFavorite(string id, bool favorite)
    {
        var p = GetProject(id);
        if (p is null) return;
        p.IsFavorite = favorite;
        UpsertProject(p);
    }

    public void AddFeedback(CaptionFeedbackRecord feedback)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare(
            "INSERT INTO feedback(id, project_id, caption, kind, created_at) VALUES(@id,@pid,@cap,@kind,@created)");
        stmt.BindText(1, feedback.Id);
        stmt.BindText(2, feedback.ProjectId);
        stmt.BindText(3, feedback.CaptionText);
        stmt.BindText(4, feedback.Kind.ToString());
        stmt.BindText(5, Fmt(feedback.CreatedAt));
        stmt.Step();
    }

    public IReadOnlyList<CaptionFeedbackRecord> GetFeedback(string projectId)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare("SELECT * FROM feedback WHERE project_id = @pid ORDER BY created_at DESC");
        stmt.BindText(1, projectId);
        var list = new List<CaptionFeedbackRecord>();
        while (stmt.Step())
        {
            list.Add(new CaptionFeedbackRecord
            {
                Id = stmt.GetText(0),
                ProjectId = stmt.GetText(1),
                CaptionText = stmt.GetText(2),
                Kind = Enum.TryParse<FeedbackKind>(stmt.GetText(3), out var k) ? k : FeedbackKind.Funny,
                CreatedAt = ParseDate(stmt.GetText(4)),
            });
        }
        return list;
    }

    public void SaveStats(PublishStats stats)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare("""
            INSERT INTO publish_stats(id, project_id, views, likes, comments, saves, shares, note, recorded_at)
            VALUES(@id,@pid,@views,@likes,@comments,@saves,@shares,@note,@recorded)
            """);
        stmt.BindText(1, stats.Id);
        stmt.BindText(2, stats.ProjectId);
        stmt.BindInt64(3, Math.Max(0, stats.Views));
        stmt.BindInt64(4, Math.Max(0, stats.Likes));
        stmt.BindInt64(5, Math.Max(0, stats.Comments));
        stmt.BindInt64(6, Math.Max(0, stats.Saves));
        stmt.BindInt64(7, Math.Max(0, stats.Shares));
        stmt.BindText(8, stats.Note ?? string.Empty);
        stmt.BindText(9, Fmt(stats.RecordedAt));
        stmt.Step();
    }

    public PublishStats? GetLatestStats(string projectId)
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare(
            "SELECT * FROM publish_stats WHERE project_id = @pid ORDER BY recorded_at DESC LIMIT 1");
        stmt.BindText(1, projectId);
        if (!stmt.Step()) return null;
        return new PublishStats
        {
            Id = stmt.GetText(0),
            ProjectId = stmt.GetText(1),
            Views = stmt.GetInt64(2),
            Likes = stmt.GetInt64(3),
            Comments = stmt.GetInt64(4),
            Saves = stmt.GetInt64(5),
            Shares = stmt.GetInt64(6),
            Note = stmt.GetText(7),
            RecordedAt = ParseDate(stmt.GetText(8)),
        };
    }

    /// <summary>Простые сравнения по стилю/теме/формату только по вручную введённой статистике.</summary>
    public IReadOnlyList<StatsSummaryRow> GetSummary()
    {
        using var db = new SqliteConnection(_dbPath);
        using var stmt = db.Prepare("""
            SELECT p.style_tag, p.topic_tag, p.format,
                   COUNT(DISTINCT p.id),
                   AVG(s.views), AVG(s.likes), AVG(s.comments), AVG(s.saves), AVG(s.shares)
            FROM publish_stats s
            JOIN projects p ON p.id = s.project_id
            GROUP BY p.style_tag, p.topic_tag, p.format
            ORDER BY AVG(s.likes) DESC
            """);
        var list = new List<StatsSummaryRow>();
        while (stmt.Step())
        {
            string formatName = stmt.GetText(2);
            list.Add(new StatsSummaryRow
            {
                Style = stmt.GetText(0),
                Topic = stmt.GetText(1),
                FormatLabel = Enum.TryParse<MemeFormat>(formatName, out var f) ? f.LabelRu() : formatName,
                ProjectsCount = stmt.GetInt64(3),
                AvgViews = stmt.GetDouble(4),
                AvgLikes = stmt.GetDouble(5),
                AvgComments = stmt.GetDouble(6),
                AvgSaves = stmt.GetDouble(7),
                AvgShares = stmt.GetDouble(8),
            });
        }
        return list;
    }

    private static MemeProject ReadProject(SqliteStatement stmt)
    {
        // Порядок колонок соответствует CREATE TABLE выше + SELECT *.
        var project = new MemeProject
        {
            Id = stmt.GetText(0),
            CreatedAt = ParseDate(stmt.GetText(1)),
            UpdatedAt = ParseDate(stmt.GetText(2)),
            Title = stmt.GetText(3),
            Source = new ImageSourceInfo
            {
                Kind = Enum.TryParse<ImageSourceKind>(stmt.GetText(4), out var kind) ? kind : ImageSourceKind.LocalFile,
                LocalPath = stmt.GetNullableText(5),
                OriginalFileName = stmt.GetNullableText(6),
                SourceUrl = stmt.GetNullableText(7),
                PinId = stmt.GetNullableText(8),
                Rights = Enum.TryParse<RightsStatus>(stmt.GetText(9), out var rights) ? rights : RightsStatus.Unknown,
                Width = (int)stmt.GetInt64(10),
                Height = (int)stmt.GetInt64(11),
                FileSizeBytes = stmt.GetInt64(12),
            },
            TopText = stmt.GetText(13),
            BottomText = stmt.GetText(14),
            StyleTag = stmt.GetText(15),
            TopicTag = stmt.GetText(16),
            Format = Enum.TryParse<MemeFormat>(stmt.GetText(17), out var fmt) ? fmt : MemeFormat.Vertical916,
            IsFavorite = stmt.GetInt64(18) != 0,
            CropScale = stmt.GetDouble(19),
            CropOffsetX = stmt.GetDouble(20),
            CropOffsetY = stmt.GetDouble(21),
            FontScale = stmt.GetDouble(22),
            TextColorHex = stmt.GetText(23),
            OutlineEnabled = stmt.GetInt64(24) != 0,
            OutlineWidth = stmt.GetDouble(25),
            TextAlignment = stmt.GetText(26),
            AnalysisJson = stmt.GetNullableText(27),
        };
        if (string.IsNullOrWhiteSpace(project.TextColorHex)) project.TextColorHex = "#FFFFFF";
        if (project.FontScale <= 0) project.FontScale = 1.0;
        if (project.CropScale < 1) project.CropScale = 1.0;
        return project;
    }
}
