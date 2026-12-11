import io.spring.gradle.dependencymanagement.dsl.DependencyManagementExtension
import org.gradle.api.tasks.testing.logging.TestExceptionFormat
import org.gradle.api.tasks.testing.logging.TestLogEvent
import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.dsl.KotlinJvmProjectExtension
import org.jetbrains.kotlin.gradle.plugin.getKotlinPluginVersion
import org.springframework.boot.gradle.plugin.SpringBootPlugin
import java.util.concurrent.atomic.AtomicLong

plugins {
    id("org.springframework.boot") version "3.5.16" apply false
    id("io.spring.dependency-management") version "1.1.7" apply false
    id("org.jlleitschuh.gradle.ktlint") version "14.2.0" apply false
    kotlin("jvm") version "2.3.20" apply false
    kotlin("plugin.spring") version "2.3.20" apply false
    kotlin("plugin.jpa") version "2.3.20" apply false
    kotlin("kapt") version "2.3.20" apply false
}

allprojects {
    group = "com.trip"
    version = "0.0.1-SNAPSHOT"

    repositories {
        mavenCentral()
    }
}

subprojects {
    apply(plugin = "org.jetbrains.kotlin.jvm")
    apply(plugin = "org.jetbrains.kotlin.plugin.spring")
    apply(plugin = "io.spring.dependency-management")
    apply(plugin = "org.jlleitschuh.gradle.ktlint")

    // Spring Boot BOM의 Kotlin 버전(1.9.x)을 Kotlin 플러그인 버전에 맞춘다.
    // 맞추지 않으면 kotlin-reflect와 Kotlin 컴파일러 내부 라이브러리까지 옛 버전으로 내려가 빌드가 깨진다.
    extensions.configure<DependencyManagementExtension> {
        imports {
            mavenBom(SpringBootPlugin.BOM_COORDINATES) {
                bomProperty("kotlin.version", getKotlinPluginVersion())
            }
        }
    }

    // JDK 21로 빌드하고 21 바이트코드로 낸다. Docker 이미지(eclipse-temurin:21)·CI(java-version 21)와 같다 (decisions/0025)
    extensions.configure<JavaPluginExtension> {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    extensions.configure<KotlinJvmProjectExtension> {
        compilerOptions {
            jvmTarget.set(JvmTarget.JVM_21)
            javaParameters.set(true)
            freeCompilerArgs.addAll("-Xjsr305=strict")
        }
    }

    dependencies {
        "implementation"("org.jetbrains.kotlin:kotlin-reflect")
        "testImplementation"("org.springframework.boot:spring-boot-starter-test")
        "testRuntimeOnly"("org.junit.platform:junit-platform-launcher")
    }

    // 테스트 개수를 로그에 남긴다 (이슈 #47). 통합 테스트는 Docker나 TEST_DB_URL이 없으면 '건너뜀'으로 끝나므로,
    // CI(CI=true)에서 건너뛴 테스트가 있으면 DB 없이 통과한 것으로 보고 실패시킨다.
    tasks.withType<Test> {
        useJUnitPlatform()
        testLogging {
            events(TestLogEvent.FAILED, TestLogEvent.SKIPPED)
            exceptionFormat = TestExceptionFormat.SHORT
        }
        val failOnSkipped = System.getenv("CI") == "true"
        // CI 값이 바뀌면 다시 돌게 한다. 입력이 아니면 CI 없이 한 번 돌린 뒤 CI=true로 돌릴 때
        // UP-TO-DATE로 건너뜀 검사 없이 통과한다
        inputs.property("failOnSkipped", failOnSkipped)
        val skipped = AtomicLong()
        afterSuite(
            KotlinClosure2<TestDescriptor, TestResult, Unit>({ suite, result ->
                if (suite.parent == null) {
                    skipped.set(result.skippedTestCount)
                    logger.lifecycle(
                        "테스트 결과 [{}]: 전체 {}개, 통과 {}, 실패 {}, 건너뜀 {}",
                        path,
                        result.testCount,
                        result.successfulTestCount,
                        result.failedTestCount,
                        result.skippedTestCount,
                    )
                }
            }),
        )
        doLast {
            if (failOnSkipped && skipped.get() > 0) {
                throw GradleException(
                    "CI에서 건너뛴 테스트가 ${skipped.get()}개 있습니다. " +
                        "통합 테스트는 Docker나 TEST_DB_URL이 있어야 실제로 돕니다 (BACKEND.md 테스트 절).",
                )
            }
        }
    }
}
