package com.frangonf.correplatano

import android.Manifest.permission.ACCESS_FINE_LOCATION
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.*
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import org.json.JSONObject
import java.util.UUID

/** User-started foreground capture. Sensor callbacks, the journal, controls
 * and interrupted-session recovery are serialized on one worker looper. */
class RecordingService : Service(), LocationListener {
    companion object {
        private const val CHANNEL = "workout"
        private const val NOTIFICATION = 730
        private val worker = Handler(HandlerThread("workout-journal").apply { start() }.looper)
        private var live: RecordingService? = null
        private var pending: Pair<String,Invoke>? = null

        private fun status(journal: RecordingJournal?): JSObject {
            val result = JSObject()
            if (journal == null) {
                result.put("state","idle")
                return result
            }
            val service = live
            val offset = if (service != null) journal.currentOffset else journal.lastOffset
            result.put("id",journal.id)
            result.put("state",when {
                journal.sealed -> "ready"
                service == null -> "interrupted"
                journal.running -> "running"
                else -> "paused"
            })
            result.put("sport",journal.sport)
            result.put("activeMs",journal.activeAt(offset))
            result.put("elapsedMs",offset)
            result.put("laps",journal.laps)
            result.put("gps",service?.hasFix() == true)
            val strap = service?.strap
            result.put("strap",strap != null)
            strap?.current?.let {
                result.put("bpm",it.bpm)
                result.put("rr",it.rr)
            }
            if (service?.hasFix() == true) {
                result.put("accuracyM",service.accuracy)
                result.put("speedMps",service.speed)
            }
            return result
        }

        fun execute(c: Context, invoke: Invoke) {
            val context = c.applicationContext
            worker.post {
                try {
                    val request = invoke.getArgs()
                    val action = request.getString("action")
                    val current = live
                    val journal = current?.journal ?: RecordingJournal.open(context)
                    if (action == "status") {
                        invoke.resolve(status(journal))
                        return@post
                    }
                    check(pending == null)
                    if (action == "devices") {
                        check(current == null)
                        invoke.resolve(PairedStraps.list(context))
                        return@post
                    }
                    if (action == "start") check(journal == null)
                    else check(journal != null && request.getString("id") == journal.id)
                    if (current != null) {
                        current.control(action)
                        invoke.resolve(status(journal))
                    } else if (action == "start" || action == "resume") {
                        check(journal?.sealed != true)
                        val key = UUID.randomUUID().toString()
                        val intent = Intent(context,RecordingService::class.java).setAction("launch").putExtra("key",key)
                        val device = PairedStraps.select(request.getString("sensor"))
                        intent.putExtra("strap",device != null)
                        pending = Pair(key,invoke)
                        try {
                            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
                            else context.startService(intent)
                        } catch (e: Exception) {
                            pending = null
                            throw e
                        }
                        worker.postDelayed({
                            if (pending?.first == key) {
                                pending = null
                                invoke.reject("start")
                            }
                        },10000L)
                    } else if (action == "finish" && journal != null && !journal.sealed) {
                        journal.interrupt()
                        journal.append("stop")
                        invoke.resolve(status(journal))
                    } else if (action == "discard" && journal != null) {
                        journal.discard()
                        invoke.resolve(status(null))
                    } else invoke.reject("state")
                } catch (_: Exception) {
                    invoke.reject("recording")
                }
            }
        }
    }

    private lateinit var journal: RecordingJournal
    private var strap: HeartSensor? = null
    private var lastFix = -1L
    private var accuracy: Float? = null
    private var speed: Float? = null
    private var listeningSince = 0L
    private val manager get() = getSystemService(LocationManager::class.java)!!
    private val notifications get() = getSystemService(NotificationManager::class.java)!!
    private fun hasFix() = lastFix >= 0L && SystemClock.elapsedRealtime() - lastFix <= 5000

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        val key = intent?.getStringExtra("key")
        if (action == "launch") {
            // Satisfy the foreground deadline before opening files or sensors.
            val started = runCatching {
                if (Build.VERSION.SDK_INT >= 26) {
                    val channel = NotificationChannel(CHANNEL,recordingText("phone_title"),NotificationManager.IMPORTANCE_LOW)
                    notifications.createNotificationChannel(channel)
                    check(notifications.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE)
                }
                check(notifications.areNotificationsEnabled())
                val first = notification(null)
                if (Build.VERSION.SDK_INT >= 29) {
                    val types = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION or if (intent?.getBooleanExtra("strap",false) == true)
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE else 0
                    startForeground(NOTIFICATION,first,types)
                } else startForeground(NOTIFICATION,first)
            }.isSuccess
            worker.post {
                val invoke = pending?.takeIf { it.first == key }?.second
                if (invoke == null) {
                    if (live == null) shutdown()
                    return@post
                }
                pending = null
                try {
                    check(started && live == null)
                    val request = invoke.getArgs()
                    val previous = RecordingJournal.open(this)
                    journal = if (request.getString("action") == "start") {
                        check(previous == null)
                        RecordingJournal.create(this,request.getString("sport"))
                    } else {
                        check(previous != null && previous.id == request.getString("id"))
                        previous.interrupt()
                        previous.append("resume")
                        previous
                    }
                    val sensor = PairedStraps.select(request.getString("sensor"))
                    strap = sensor?.let { HeartSensor(this,worker,it,::heartRate) }
                    live = this
                    listen()
                    refresh()
                    worker.postDelayed(checkpoint,5000L)
                    invoke.resolve(status(journal))
                } catch (_: Exception) {
                    shutdown()
                    invoke.reject("start")
                }
            }
        } else {
            // A stale notification must never restart an interrupted workout.
            worker.post {
                if (live !== this) {
                    stopSelf(startId)
                } else if (key == journal.id && action != null) {
                    control(action)
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun control(action: String) {
        try {
            when {
                action == "pause" && journal.running -> {
                    journal.append("pause")
                    unlisten()
                }
                action == "resume" && !journal.running -> {
                    journal.append("resume")
                    listen()
                }
                action == "lap" && journal.running && journal.laps < 1499 -> journal.append("lap")
                action == "finish" -> {
                    journal.append("stop")
                    shutdown()
                    return
                }
                else -> return
            }
            refresh()
        } catch (_: Exception) {
            shutdown()
        }
    }

    private val checkpoint = object : Runnable {
        override fun run() {
            if (live !== this@RecordingService) return
            try {
                check(checkSelfPermission(ACCESS_FINE_LOCATION) == 0 && notifications.areNotificationsEnabled())
                if (journal.nearLimit || journal.currentOffset >= RecordingJournal.MAX_MS) {
                    control("finish")
                    return
                }
                if (journal.running && journal.currentOffset-journal.lastOffset >= 5000) journal.append("tick")
                if (!hasFix() && lastFix >= 0) lostFix()
                if (journal.running) strap?.checkSignal()
                refresh()
                worker.postDelayed(this,5000L)
            } catch (_: Exception) {
                shutdown()
            }
        }
    }

    private fun listen() {
        check(checkSelfPermission(ACCESS_FINE_LOCATION) == 0)
        strap?.connect()
        listeningSince = SystemClock.elapsedRealtime()
        manager.requestLocationUpdates(LocationManager.GPS_PROVIDER,1000L,0f,this,worker.looper)
    }

    private fun unlisten() {
        strap?.close()
        runCatching { manager.removeUpdates(this) }
        lastFix = -1
    }

    private fun heartRate(reading: HeartReading?) {
        if (live !== this || !journal.running) return
        try {
            if (reading == null) journal.append("hrGap")
            else journal.append("hr",JSONObject().put("bpm",reading.bpm).put("rr",reading.rr))
        } catch (_: Exception) {
            shutdown()
        }
    }

    private fun lostFix() {
        if (live !== this || !journal.running) return
        lastFix = -1
        runCatching { journal.append("gpsGap") }.onFailure { shutdown() }
    }

    override fun onLocationChanged(location: Location) {
        if (live !== this || !journal.running) return
        val stamp = location.elapsedRealtimeNanos / 1_000_000L
        if (stamp < listeningSince || stamp <= lastFix) return
        val age = SystemClock.elapsedRealtime() - stamp
        if (!location.hasAccuracy() || location.accuracy !in 0.01f..15f || age !in 0L..2000L ||
            (location.hasSpeed() && location.speed !in 0f..12f)) {
            lostFix()
            return
        }
        try {
            lastFix = stamp
            speed = location.speed.takeIf { location.hasSpeed() }
            accuracy = location.accuracy
            val fix = JSONObject().put("lat",location.latitude).put("lon",location.longitude)
                .put("age",age).put("accuracy",accuracy).put("speed",speed)
            journal.append("fix",fix)
        } catch (_: Exception) {
            shutdown()
        }
    }

    override fun onProviderDisabled(provider: String) = lostFix()
    override fun onProviderEnabled(provider: String) {}
    @Deprecated("Legacy LocationListener")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}

    private fun shutdown() {
        if (live === this) live = null
        worker.removeCallbacks(checkpoint)
        unlisten()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        worker.post {
            if (live === this) {
                live = null
                worker.removeCallbacks(checkpoint)
                unlisten()
            }
        }
        super.onDestroy()
    }

    private fun refresh() = notifications.notify(NOTIFICATION,notification(journal))

    @Suppress("DEPRECATION")
    private fun notification(draft: RecordingJournal?): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this,CHANNEL) else Notification.Builder(this)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        builder.setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(recordingText("phone_title"))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setOngoing(true).setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(this,0,it,flags))
        }
        if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if (draft != null) {
            val status = when {
                !draft.running -> "phone_paused"
                hasFix() -> "phone_running"
                else -> "phone_searching"
            }
            builder.setContentText(recordingText(status))
            fun button(action: String) {
                val intent = Intent(this,RecordingService::class.java).setAction(action).putExtra("key",draft.id)
                val pending = PendingIntent.getService(this,draft.id.hashCode(),intent,flags)
                builder.addAction(0,recordingText("phone_"+action),pending)
            }
            button(if (draft.running) "pause" else "resume")
            if (draft.running) button("lap")
            button("finish")
        }
        return builder.build()
    }
}
