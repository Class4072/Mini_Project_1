package com.trip.api.security

import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty
import org.springframework.data.redis.core.StringRedisTemplate
import org.springframework.stereotype.Component
import java.time.Duration
import java.time.Instant
import java.util.concurrent.ConcurrentHashMap

/** Refresh 토큰 저장소 (로그아웃·탈퇴 시 무효화 및 Rotation 검증용) */
interface RefreshTokenStore {
    fun save(userId: Long, tokenId: String, ttlSeconds: Long)

    fun exists(userId: Long, tokenId: String): Boolean

    fun delete(userId: Long, tokenId: String)

    fun deleteAllByUser(userId: Long)
}

@Component
@ConditionalOnProperty(name = ["spring.cache.type"], havingValue = "redis", matchIfMissing = true)
class RedisRefreshTokenStore(private val redisTemplate: StringRedisTemplate) : RefreshTokenStore {
    override fun save(userId: Long, tokenId: String, ttlSeconds: Long) {
        val ttl = Duration.ofSeconds(ttlSeconds)
        redisTemplate.opsForValue().set(tokenKey(userId, tokenId), "1", ttl)
        // 탈퇴 시 KEYS 스캔 없이 사용자 토큰을 일괄 삭제하기 위해 tokenId를 Set 인덱스에 함께 둔다
        val index = indexKey(userId)
        redisTemplate.opsForSet().add(index, tokenId)
        redisTemplate.expire(index, ttl)
    }

    override fun exists(userId: Long, tokenId: String): Boolean = redisTemplate.hasKey(tokenKey(userId, tokenId))

    override fun delete(userId: Long, tokenId: String) {
        redisTemplate.delete(tokenKey(userId, tokenId))
        redisTemplate.opsForSet().remove(indexKey(userId), tokenId)
    }

    override fun deleteAllByUser(userId: Long) {
        val index = indexKey(userId)
        val tokenIds = redisTemplate.opsForSet().members(index).orEmpty()
        if (tokenIds.isNotEmpty()) {
            redisTemplate.delete(tokenIds.map { tokenKey(userId, it) })
        }
        redisTemplate.delete(index)
    }

    private fun tokenKey(userId: Long, tokenId: String): String = "auth:refresh:$userId:$tokenId"

    private fun indexKey(userId: Long): String = "auth:refresh-index:$userId"
}

/** Redis가 꺼진 로컬·테스트 환경(`spring.cache.type=none`)용 인메모리 저장소 */
@Component
@ConditionalOnProperty(name = ["spring.cache.type"], havingValue = "none")
class InMemoryRefreshTokenStore : RefreshTokenStore {
    private val tokens = ConcurrentHashMap<String, Instant>()

    override fun save(userId: Long, tokenId: String, ttlSeconds: Long) {
        tokens[key(userId, tokenId)] = Instant.now().plusSeconds(ttlSeconds)
    }

    override fun exists(userId: Long, tokenId: String): Boolean {
        val exp = tokens[key(userId, tokenId)] ?: return false
        if (Instant.now().isAfter(exp)) {
            tokens.remove(key(userId, tokenId))
            return false
        }
        return true
    }

    override fun delete(userId: Long, tokenId: String) {
        tokens.remove(key(userId, tokenId))
    }

    override fun deleteAllByUser(userId: Long) {
        val prefix = "$userId:"
        tokens.keys.removeIf { it.startsWith(prefix) }
    }

    private fun key(userId: Long, tokenId: String): String = "$userId:$tokenId"
}
