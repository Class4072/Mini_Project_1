package com.trip.core.domain.user

import org.springframework.data.jpa.repository.JpaRepository

interface UserRepository : JpaRepository<User, Long> {
    fun findByProviderAndProviderIdAndDeletedAtIsNull(provider: AuthProvider, providerId: String): User?

    fun findByIdAndDeletedAtIsNull(id: Long): User?
}
