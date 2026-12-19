package com.estio.simrelay

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress

class TrendsRelayPolicyTest {
    private fun ip(text: String): InetAddress = InetAddress.getByName(text) // literals only: no DNS lookup happens

    @Test
    fun acceptsOnlyHostsInThePlatformList() {
        assertNull(TrendsRelayPolicy.hostIssue("instagram", "www.instagram.com", 443))
        assertNull(TrendsRelayPolicy.hostIssue("instagram", "scontent.cdninstagram.com", 443))
        assertNull(TrendsRelayPolicy.hostIssue("facebook", "static.xx.fbcdn.net", 443))
        assertNull(TrendsRelayPolicy.hostIssue("tiktok", "v16.tiktokcdn-us.com", 443))
        assertNull(TrendsRelayPolicy.hostIssue("youtube", "i.ytimg.com", 443))
        assertNull(TrendsRelayPolicy.hostIssue("youtube", "accounts.google.com", 443))
        assertEquals("not_allowed", TrendsRelayPolicy.hostIssue("youtube", "rr1---sn.googlevideo.com", 443))
        assertEquals("not_allowed", TrendsRelayPolicy.hostIssue("youtube", "www.google.com", 443))
        assertEquals("not_allowed", TrendsRelayPolicy.hostIssue("instagram", "www.facebook.com", 443))
        assertEquals("not_allowed", TrendsRelayPolicy.hostIssue("instagram", "instagram.com.evil.example.org", 443))
        assertEquals("not_allowed", TrendsRelayPolicy.hostIssue("instagram", "notinstagram.com", 443))
        assertEquals("unknown_platform", TrendsRelayPolicy.hostIssue("whatsapp", "www.whatsapp.com", 443))
        assertEquals("unknown_platform", TrendsRelayPolicy.hostIssue("", "www.instagram.com", 443))
        assertEquals("unknown_platform", TrendsRelayPolicy.hostIssue(null, "www.instagram.com", 443))
    }

    @Test
    fun refusesPortsLiteralsAndReservedNames() {
        assertEquals("port", TrendsRelayPolicy.hostIssue("instagram", "www.instagram.com", 80))
        assertEquals("port", TrendsRelayPolicy.hostIssue("instagram", "www.instagram.com", 8443))
        assertEquals("port", TrendsRelayPolicy.hostIssue("instagram", "www.instagram.com", 0))
        for (literal in listOf("127.0.0.1", "169.254.169.254", "10.0.0.1", "0x7f000001", "[::1]", "::1", "fe80::1%eth0", "2130706433")) {
            assertEquals(literal, "ip_literal", TrendsRelayPolicy.hostIssue("instagram", literal, 443))
        }
        for (name in listOf("localhost", "db.internal", "printer.local", "metadata.google.internal", "metadata", "instagram.com.internal", "x.localhost")) {
            assertNotNull(name, TrendsRelayPolicy.hostIssue("instagram", name, 443))
        }
        for (bad in listOf("", "WWW.INSTAGRAM.COM", "www.instagram.com.", "instagram.com@evil.example.org", "www.instagram.com/x", "a..instagram.com", "-a.instagram.com", "www instagram.com", "instagram")) {
            assertNotNull(bad, TrendsRelayPolicy.hostIssue("instagram", bad, 443))
        }
        assertEquals("malformed", TrendsRelayPolicy.hostIssue("instagram", null, 443))
        assertEquals("malformed", TrendsRelayPolicy.hostIssue("instagram", "a".repeat(254), 443))
    }

    @Test
    fun acceptsPublicAddresses() {
        for (text in listOf("93.184.216.34", "157.240.1.35", "2a03:2880:f12f:83:face:b00c:0:25de", "2606:4700::6810:85e5", "64:ff9b::5db8:d822")) {
            assertNull(text, TrendsRelayPolicy.addressIssue(ip(text)))
        }
        assertTrue(TrendsRelayPolicy.allPublic(listOf(ip("93.184.216.34"), ip("2606:4700::6810:85e5"))))
    }

    @Test
    fun refusesPrivateAndSpecialAddresses() {
        val refused = mapOf(
            "10.1.2.3" to "private", "172.16.0.9" to "private", "172.31.255.255" to "private", "192.168.1.10" to "private", "0.0.0.0" to "private",
            "127.0.0.1" to "loopback", "169.254.169.254" to "metadata", "169.254.10.10" to "link_local",
            "100.64.0.1" to "carrier_nat", "100.127.255.254" to "carrier_nat",
            "198.18.0.1" to "private", "192.0.2.5" to "private", "203.0.113.9" to "private", "224.0.0.1" to "private", "255.255.255.255" to "private",
            "::1" to "loopback", "::" to "reserved", "fd12:3456::1" to "unique_local", "fc00::1" to "unique_local", "fe80::1" to "link_local",
            "fec0::1" to "reserved", "ff02::1" to "reserved", "2001:db8::1" to "reserved", "2001:0:4136:e378:8000:63bf:3fff:fdd2" to "reserved",
            "64:ff9b::a00:1" to "nat64", "64:ff9b::a9fe:a9fe" to "nat64", "64:ff9b::7f00:1" to "nat64", "64:ff9b:1::a00:1" to "nat64",
            "2002:a00:1::1" to "mapped_private", "2002:7f00:1::1" to "mapped_private", "100::1" to "reserved",
        )
        for ((text, why) in refused) assertEquals(text, why, TrendsRelayPolicy.addressIssue(ip(text)))
        // IPv4 written inside IPv6. Java turns a mapped address into an Inet4Address, so also test the raw 16 bytes.
        val mappedLoopback = ByteArray(16).also { it[10] = 0xff.toByte(); it[11] = 0xff.toByte(); it[12] = 127; it[15] = 1 }
        assertEquals("mapped_private", TrendsRelayPolicy.addressIssue(mappedLoopback))
        val mappedPublic = ByteArray(16).also { it[10] = 0xff.toByte(); it[11] = 0xff.toByte(); it[12] = 93; it[13] = 184.toByte(); it[14] = 216.toByte(); it[15] = 34 }
        assertNull(TrendsRelayPolicy.addressIssue(mappedPublic))
        val compatible = ByteArray(16).also { it[12] = 10; it[15] = 1 }
        assertEquals("reserved", TrendsRelayPolicy.addressIssue(compatible))
        assertEquals("malformed", TrendsRelayPolicy.addressIssue(ByteArray(5)))
        assertEquals("malformed", TrendsRelayPolicy.addressIssue(ByteArray(0)))
    }

    @Test
    fun oneBadAnswerRefusesTheWholeName() {
        assertFalse(TrendsRelayPolicy.allPublic(listOf(ip("93.184.216.34"), ip("10.0.0.5"))))
        assertFalse(TrendsRelayPolicy.allPublic(listOf(ip("10.0.0.5"), ip("93.184.216.34"))))
        assertFalse(TrendsRelayPolicy.allPublic(emptyList()))
    }

    @Test
    fun streamCapsNeverExceedTheHardCap() {
        assertEquals(1_000_000L, TrendsRelayPolicy.streamCap(1_000_000L))
        assertEquals(TrendsRelayPolicy.HARD_STREAM_BYTES, TrendsRelayPolicy.streamCap(0L))
        assertEquals(TrendsRelayPolicy.HARD_STREAM_BYTES, TrendsRelayPolicy.streamCap(-5L))
        assertEquals(TrendsRelayPolicy.HARD_STREAM_BYTES, TrendsRelayPolicy.streamCap(Long.MAX_VALUE))
        assertEquals(128L * 1024 * 1024, TrendsRelayPolicy.HARD_STREAM_BYTES)
    }

    @Test
    fun budgetCountsBothDirectionsAndStopsAtTheCap() {
        val budget = TrendsStreamBudget(10)
        assertTrue(budget.add(4))
        assertTrue(budget.add(6))
        assertEquals(10L, budget.used())
        assertFalse(budget.add(1))
        assertFalse(TrendsStreamBudget(10).add(-1))
    }

    @Test
    fun theProtocolMatchesTheServer() {
        assertEquals(1, TrendsRelayPolicy.PROTOCOL_VERSION)
        assertEquals("trends", TrendsRelayPolicy.LISTENER_TAG)
        assertEquals(16, TrendsRelayPolicy.MAX_STREAMS)
        assertEquals(setOf("instagram", "facebook", "tiktok", "youtube"), TrendsRelayPolicy.PLATFORM_DESTINATIONS.keys)
    }
}
