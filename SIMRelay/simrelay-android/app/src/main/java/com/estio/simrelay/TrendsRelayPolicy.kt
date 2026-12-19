package com.estio.simrelay

import java.net.InetAddress

/**
 * Studio Trends restricted relay (phase 5, subtask 3): what this phone accepts from the gateway's Trends listener.
 *
 * The WhatsApp tunnel is unchanged. A Trends stream is a different class of stream: it is accepted ONLY when the gateway's `open` frame
 * carries `listener = "trends"` and a platform this app knows, and the host sits inside THIS app's own list for that platform. The lists
 * below are embedded on purpose: a gateway cannot widen them. They must equal PLATFORM_DESTINATIONS in
 * lib/studio/trends/devices/policy.ts (a TypeScript test compares the two files). The address rules mirror relayAddressIssue in
 * lib/studio/trends/devices/relay-policy.ts.
 *
 * Every Trends stream also needs: port 443, a domain name (never an IP literal), every DNS answer public (one private answer refuses the
 * stream, so a name cannot be re-bound to an inside address), and a byte cap (both directions) of at most [HARD_STREAM_BYTES].
 */
internal object TrendsRelayPolicy {
    const val PROTOCOL_VERSION = 1
    const val LISTENER_TAG = "trends"
    const val MAX_STREAMS = 16
    const val HARD_STREAM_BYTES = 128L * 1024L * 1024L

    /** Final destination suffixes per platform. Keep equal to PLATFORM_DESTINATIONS (policy.ts). */
    val PLATFORM_DESTINATIONS: Map<String, List<String>> = mapOf(
        "instagram" to listOf("instagram.com", "cdninstagram.com", "fbcdn.net"),
        "facebook" to listOf("facebook.com", "fbcdn.net"),
        "tiktok" to listOf("tiktok.com", "tiktokcdn.com", "tiktokcdn-us.com", "ttwstatic.com"),
        "youtube" to listOf("youtube.com", "ytimg.com", "accounts.google.com", "gstatic.com", "ggpht.com", "yt3.googleusercontent.com"),
    )

    private val BLOCKED_NAME = Regex("(^|\\.)(localhost|local|internal|lan|home|corp|test|invalid|example|onion|arpa|intranet|private)$")
    private val METADATA = setOf("metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal")
    private val HOST = Regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,24}$")

    private fun within(host: String, suffix: String) = host == suffix || host.endsWith(".$suffix")

    /** Null when a Trends stream to [host]:[port] for [platform] may open. Upper case, a trailing dot, IP literals and other ports are refused. */
    fun hostIssue(platform: String?, host: String?, port: Int): String? {
        val suffixes = PLATFORM_DESTINATIONS[platform ?: ""] ?: return "unknown_platform"
        if (host.isNullOrEmpty() || host.length > 253) return "malformed"
        if (port != 443) return "port"
        if (host.any { it in ":[]%/@\\" || it.isWhitespace() } || host.matches(Regex("^[0-9.]+$")) || host.startsWith("0x", ignoreCase = true)) return "ip_literal"
        if (host != host.lowercase() || host.endsWith(".") || !HOST.matches(host)) return "malformed"
        if (host in METADATA || BLOCKED_NAME.containsMatchIn(host)) return "reserved"
        return if (suffixes.any { within(host, it) }) null else "not_allowed"
    }

    private fun ipv4Denied(a: Int, b: Int, c: Int): Boolean =
        a == 0 || a == 10 || a == 127 || (a == 100 && b in 64..127) || (a == 169 && b == 254) || (a == 172 && b in 16..31) ||
            (a == 192 && b == 0 && c == 0) || (a == 192 && b == 0 && c == 2) || (a == 192 && b == 88 && c == 99) || (a == 192 && b == 168) ||
            (a == 198 && (b == 18 || b == 19)) || (a == 198 && b == 51 && c == 100) || (a == 203 && b == 0 && c == 113) || a >= 224

    private fun ipv4Issue(a: Int, b: Int, c: Int, d: Int): String? = when {
        a == 169 && b == 254 && c == 169 && d == 254 -> "metadata"
        a == 127 -> "loopback"
        a == 169 && b == 254 -> "link_local"
        a == 100 && b in 64..127 -> "carrier_nat"
        ipv4Denied(a, b, c) -> "private"
        else -> null
    }

    /** Why [bytes] (4 or 16 raw address bytes) may not be dialed, or null for a public address. */
    fun addressIssue(bytes: ByteArray): String? {
        fun u(i: Int) = bytes[i].toInt() and 0xff
        if (bytes.size == 4) return ipv4Issue(u(0), u(1), u(2), u(3))
        if (bytes.size != 16) return "malformed"
        val w = IntArray(8) { (u(2 * it) shl 8) or u(2 * it + 1) }
        fun embedded(hi: Int, lo: Int) = ipv4Issue(hi shr 8, hi and 255, lo shr 8, lo and 255)
        if (w.all { it == 0 }) return "reserved"
        if (w.take(7).all { it == 0 } && w[7] == 1) return "loopback"
        if (w.take(5).all { it == 0 } && w[5] == 0xffff) return if (embedded(w[6], w[7]) != null) "mapped_private" else null
        if (w.take(6).all { it == 0 }) return "reserved"
        // NAT64 well-known prefix: a public IPv4 behind it is fine on IPv6-only mobile networks; a private one, or any other use, is not.
        if (w[0] == 0x64 && w[1] == 0xff9b) return if (w.slice(2..5).all { it == 0 } && embedded(w[6], w[7]) == null) null else "nat64"
        if (w[0] == 0x2002) return if (embedded(w[1], w[2]) != null) "mapped_private" else null
        if ((w[0] and 0xfe00) == 0xfc00) return "unique_local"
        if ((w[0] and 0xffc0) == 0xfe80) return "link_local"
        if ((w[0] and 0xffc0) == 0xfec0) return "reserved"
        if ((w[0] and 0xff00) == 0xff00) return "reserved"
        if (w[0] == 0x2001 && (w[1] == 0 || w[1] == 0xdb8)) return "reserved"
        if (w[0] == 0x100 && w[1] == 0 && w[2] == 0 && w[3] == 0) return "reserved"
        return null
    }

    fun addressIssue(address: InetAddress): String? = addressIssue(address.address)

    /** Every answer must be public. An empty answer is refused. */
    fun allPublic(addresses: List<InetAddress>): Boolean = addresses.isNotEmpty() && addresses.all { addressIssue(it) == null }

    /** The byte cap of one Trends stream: the gateway may lower it, never raise it above [HARD_STREAM_BYTES]. */
    fun streamCap(frameMaxBytes: Long): Long =
        if (frameMaxBytes in 1..HARD_STREAM_BYTES) frameMaxBytes else HARD_STREAM_BYTES
}

/** Counts the bytes of one Trends stream, both directions. [add] returns false once the cap is passed: the stream must close then. */
internal class TrendsStreamBudget(val cap: Long) {
    private var used = 0L

    @Synchronized
    fun add(bytes: Int): Boolean {
        if (bytes < 0) return false
        used += bytes
        return used <= cap
    }

    @Synchronized
    fun used(): Long = used
}
