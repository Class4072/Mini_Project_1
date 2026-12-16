package com.trip.core.domain.user

import com.trip.core.domain.BaseTimeEntity
import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.GeneratedValue
import jakarta.persistence.GenerationType
import jakarta.persistence.Id
import jakarta.persistence.Table
import java.time.Instant

/** 회원 (DATABASE.md 4.7, V8 소셜 로그인 확장) */
@Entity
@Table(name = "users")
class User(
    @Enumerated(EnumType.STRING)
    @Column(name = "provider", nullable = false, length = 20)
    val provider: AuthProvider,
    @Column(name = "provider_id", nullable = false, length = 100)
    val providerId: String,
    email: String? = null,
    nickname: String,
) : BaseTimeEntity() {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    var id: Long = 0L
        protected set

    @Column(name = "email", length = 255)
    var email: String? = email
        protected set

    @Column(name = "nickname", nullable = false, length = 50)
    var nickname: String = nickname
        protected set

    @Column(name = "deleted_at")
    var deletedAt: Instant? = null
        protected set

    val isDeleted: Boolean
        get() = deletedAt != null

    fun updateProfile(nickname: String, email: String?) {
        this.nickname = nickname.take(50)
        if (!email.isNullOrBlank()) {
            this.email = email
        }
    }

    fun withdraw(now: Instant = Instant.now()) {
        if (deletedAt == null) {
            deletedAt = now
        }
    }
}
