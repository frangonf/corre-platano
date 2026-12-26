package com.frangonf.correplatano

import android.bluetooth.*
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.SystemClock
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import java.util.UUID

/** Standard Bluetooth Heart Rate Measurement (0x2A37). RR presence is a
 * signal flag only. Neither R-R intervals nor device IDs enter the journal. */
internal data class HeartReading(val bpm: Int, val rr: Boolean)

internal fun heartReading(bytes: ByteArray): HeartReading? {
    if (bytes.size < 2) return null
    val flags = bytes[0].toInt() and 255
    if (flags and 6 == 4) return null  // contact supported, but not detected
    val wide = flags and 1 != 0
    val length = (if (wide) 3 else 2) + (if (flags and 8 != 0) 2 else 0)
    if (bytes.size < length) return null
    val high = if (wide) (bytes[2].toInt() and 255) shl 8 else 0
    val bpm = high + (bytes[1].toInt() and 255)
    if (bpm !in 1..254) return null
    val rr = flags and 16 != 0
    if (rr && (bytes.size < length+2 || (bytes.size-length)%2 != 0)) return null
    return HeartReading(bpm,rr)
}

// Per-picker opaque handles expire when the app process dies. No Bluetooth
// scan, no MAC address in the WebView, no automatic device selection.
internal object PairedStraps {
    private val byId = mutableMapOf<String,BluetoothDevice>()

    fun list(c: Context): JSObject {
        val adapter = checkNotNull(c.getSystemService(BluetoothManager::class.java)?.adapter)
        check(adapter.isEnabled)
        byId.clear()
        val rows = JSArray()
        for (device in adapter.bondedDevices) {
            if (device.type != BluetoothDevice.DEVICE_TYPE_LE && device.type != BluetoothDevice.DEVICE_TYPE_DUAL) continue
            val key = UUID.randomUUID().toString()
            byId[key] = device
            rows.put(JSObject().apply {
                put("id",key)
                put("name",device.name?.take(64) ?: "")
            })
        }
        return JSObject().apply { put("devices",rows) }
    }

    fun select(key: String) = if (key.isEmpty()) null else checkNotNull(byId[key])
}

/** All GATT operations and deliveries are serialized on the service worker.
 * A queued callback from a disconnected sensor cannot fill a later gap. */
internal class HeartSensor(
    private val context: Context,
    private val handler: Handler,
    private val device: BluetoothDevice,
    private val emit: (HeartReading?) -> Unit
) : BluetoothGattCallback() {
    private val serviceId = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb")
    private val measurementId = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb")
    private val clientConfig = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
    private var connection: BluetoothGatt? = null
    private var attempt = 0L
    private var last = 0L
    private var reading: HeartReading? = null
    val current get() = reading?.takeIf { SystemClock.elapsedRealtime()-last <= 5000 }

    fun connect() {
        close()
        attempt = SystemClock.elapsedRealtime()
        connection = runCatching { device.connectGatt(context,false,this,BluetoothDevice.TRANSPORT_LE) }.getOrNull()
    }

    fun checkSignal() {
        val now = SystemClock.elapsedRealtime()
        if (reading != null && current == null) gap()
        // Retry only for the explicitly selected strap, while recording.
        if (now-maxOf(attempt,last) >= 30000) connect()
    }

    fun close() {
        val gatt = connection
        connection = null
        reading = null
        runCatching { gatt?.disconnect() }
        runCatching { gatt?.close() }
    }

    private fun gap() {
        if (reading != null) {
            reading = null
            emit(null)
        }
    }

    private fun deliver(gatt: BluetoothGatt, action: () -> Unit) {
        handler.post {
            if (connection !== gatt) return@post
            try {
                action()
            } catch (_: Exception) {
                gap()
                close()
            }
        }
    }

    override fun onConnectionStateChange(gatt: BluetoothGatt,status: Int,newState: Int) = deliver(gatt) {
        check(status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED)
        check(gatt.discoverServices())
    }

    @Suppress("DEPRECATION")
    override fun onServicesDiscovered(gatt: BluetoothGatt,status: Int) = deliver(gatt) {
        check(status == BluetoothGatt.GATT_SUCCESS)
        val hr = checkNotNull(gatt.getService(serviceId)?.getCharacteristic(measurementId))
        val config = checkNotNull(hr.getDescriptor(clientConfig))
        check(gatt.setCharacteristicNotification(hr,true))
        val enable = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        if (Build.VERSION.SDK_INT >= 33) {
            check(gatt.writeDescriptor(config,enable) == BluetoothStatusCodes.SUCCESS)
        } else {
            config.value = enable
            check(gatt.writeDescriptor(config))
        }
    }

    override fun onDescriptorWrite(gatt: BluetoothGatt,descriptor: BluetoothGattDescriptor,status: Int) = deliver(gatt) {
        check(status == BluetoothGatt.GATT_SUCCESS)
    }

    @Deprecated("API 32 and below")
    @Suppress("DEPRECATION")
    override fun onCharacteristicChanged(gatt: BluetoothGatt,field: BluetoothGattCharacteristic) {
        field.value?.let { onCharacteristicChanged(gatt,field,it.copyOf()) }
    }

    override fun onCharacteristicChanged(gatt: BluetoothGatt,field: BluetoothGattCharacteristic,value: ByteArray) {
        if (field.uuid != measurementId) return
        val now = SystemClock.elapsedRealtime()
        val sample = heartReading(value)
        deliver(gatt) {
            when {
                sample == null || SystemClock.elapsedRealtime()-now > 2000L -> gap()
                reading == null || now-last >= 500 -> {
                    reading = sample
                    last = now
                    emit(sample)
                }
            }
        }
    }
}
