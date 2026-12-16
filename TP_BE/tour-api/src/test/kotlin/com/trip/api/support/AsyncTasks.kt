package com.trip.api.support

import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import org.springframework.core.task.TaskDecorator
import java.time.Duration
import java.util.concurrent.atomic.AtomicInteger

/**
 * 비동기 작업(@Async: 편집 저장 뒤 AI 문구 갱신 등)이 모두 끝날 때까지 기다린다 (이슈 #82).
 * 정해진 시간을 기다리는 대신, 작업을 실행기에 넣는 순간(넣는 쪽 스레드에서) 세고 끝날 때 빼서 남은 작업이 없을 때까지 본다.
 * 요청이 끝나기 전에 작업이 들어가므로, 요청 직후 기다리면 그 요청이 넣은 작업까지 기다린다.
 */
object AsyncTasks {
    private val running = AtomicInteger()
    private val submitted = AtomicInteger()

    /** 지금까지 실행기에 들어온 작업 수. 늘지 않으면 아래 데코레이터가 실행기에 붙지 않아 [awaitIdle]이 기다리지 않는 것이다 */
    val submittedCount: Int
        get() = submitted.get()

    val decorator =
        TaskDecorator { task ->
            submitted.incrementAndGet()
            running.incrementAndGet()
            Runnable {
                try {
                    task.run()
                } finally {
                    running.decrementAndGet()
                }
            }
        }

    fun awaitIdle(timeout: Duration = Duration.ofSeconds(10)) {
        val deadline = System.nanoTime() + timeout.toNanos()
        while (running.get() > 0) {
            check(System.nanoTime() < deadline) {
                "${timeout.seconds}초 안에 비동기 작업이 끝나지 않았습니다 (남은 작업 ${running.get()}개)."
            }
            Thread.sleep(10)
        }
    }
}

/** Spring Boot가 기본 비동기 실행기(applicationTaskExecutor)에 하나뿐인 TaskDecorator 빈을 붙인다 */
@TestConfiguration(proxyBeanMethods = false)
class AsyncTasksConfig {
    @Bean
    fun countingTaskDecorator(): TaskDecorator = AsyncTasks.decorator
}
