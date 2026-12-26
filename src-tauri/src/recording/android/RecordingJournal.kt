package com.frangonf.correplatano

import android.content.Context
import android.os.SystemClock
import android.provider.Settings
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.util.TimeZone
import java.util.UUID

/** Monotonic offsets for the current process. Downtime always belongs to a
 * stopped timer. A reboot or wall-clock change cannot advance active time. */
internal class RecordingJournal private constructor(
    private val file: File,
    private val boot: Int,
    val id: String,
    val sport: String,
    private var last: JSONObject
) {
    companion object {
        const val MAX_MS = 86_400_000L
        private const val LIMIT = 32L * 1024 * 1024
        private fun path(c: Context) = File(c.noBackupFilesDir, "recording-v1.jsonl")
        private fun boot(c: Context) = Settings.Global.getInt(c.contentResolver, Settings.Global.BOOT_COUNT, -1)

        fun create(c: Context, sport: String): RecordingJournal {
            require(sport == "running" || sport == "walking")
            val file = path(c)
            check(!file.exists())
            val wall = System.currentTimeMillis()
            val id = UUID.randomUUID().toString()
            val initial = JSONObject().put("event","start").put("t",0L)
                .put("version",1).put("utc",wall).put("sport",sport).put("id",id)
                .put("offset",TimeZone.getDefault().getOffset(wall) / 60000)
                .put("clock",SystemClock.elapsedRealtime()).put("boot",boot(c))
                .put("active",0L).put("laps",0).put("running",true)
            val journal = RecordingJournal(file,boot(c),id,sport,initial)
            journal.write(initial)
            return journal
        }

        // Every complete row is a checkpoint. Only an uncommitted final
        // partial row can be trimmed. Never silently replace a valid draft.
        fun open(c: Context): RecordingJournal? {
            val file = path(c)
            if (!file.exists()) return null
            return RandomAccessFile(file,"rw").use { stream ->
                val end = stream.length()
                check(end <= LIMIT)
                val from = (end - 4096L).coerceAtLeast(0)
                stream.seek(from)
                val tail = ByteArray((end-from).toInt())
                stream.readFully(tail)
                val text = tail.toString(Charsets.US_ASCII)
                val committed = text.lastIndexOf('\n') + 1
                if (committed == 0 && from == 0L) {
                    // Start failed before any complete event was durable.
                    check(file.delete())
                    return null
                }
                check(committed > 0)
                val last = JSONObject(text.substring(0,committed-1).substringAfterLast('\n'))
                if (committed != text.length) stream.setLength(from + committed)
                stream.seek(0)
                val first = JSONObject(stream.readLine())
                check(first.getInt("version") == 1)
                RecordingJournal(file,boot(c),first.getString("id"),first.getString("sport"),last)
            }
        }
    }

    val sealed get() = last.getString("event") == "stop"
    val running get() = last.getBoolean("running")
    val laps get() = last.getInt("laps")
    val lastOffset get() = last.getLong("t")
    val nearLimit get() = file.length() >= LIMIT - 4096 || lastOffset >= MAX_MS
    val currentOffset: Long get() {
        val delta = SystemClock.elapsedRealtime() - last.getLong("clock")
        if (boot != last.getInt("boot") || delta < 0) return lastOffset
        return (lastOffset + delta).coerceAtMost(MAX_MS)
    }
    fun activeAt(t: Long) = last.getLong("active") + if (running) t-lastOffset else 0L

    private fun write(row: JSONObject) {
        val line = (row.toString()+"\n").toByteArray(Charsets.UTF_8)
        check(line.size <= 1024 && file.length() + line.size <= LIMIT)
        FileOutputStream(file,true).use {
            it.write(line)
            it.fd.sync()
        }
        last = row
    }

    fun append(kind: String, data: JSONObject = JSONObject()) {
        check(!sealed)
        val now = SystemClock.elapsedRealtime()
        val sameBoot = boot == last.getInt("boot") && now >= last.getLong("clock")
        val t = if (kind == "interrupted" || !sameBoot) lastOffset
            else (lastOffset + now-last.getLong("clock")).coerceAtMost(MAX_MS)
        val active = activeAt(t)
        val nextRunning = when(kind) {
            "resume" -> { check(!running && !nearLimit && t < MAX_MS); true }
            "interrupted", "pause" -> { check(running); false }
            "stop" -> false
            else -> { check(running && !nearLimit); true }
        }
        val frozen = kind == "interrupted"
        write(data.put("event",kind).put("t",t)
            .put("clock", if (frozen) last.getLong("clock") else now)
            .put("boot", if (frozen) last.getInt("boot") else boot)
            .put("active",active).put("running",nextRunning)
            .put("laps",laps + if (kind=="lap") 1 else 0))
    }

    // After service death the last checkpoint is the last known active
    // instant. Do not treat process downtime as an inferred GPS segment.
    fun interrupt() {
        if (running) append("interrupted")
    }

    fun discard() = check(file.delete())
}
