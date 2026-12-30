import org.jetbrains.intellij.platform.gradle.IntelliJPlatformType
import org.jetbrains.intellij.platform.gradle.tasks.RunIdeTask

plugins {
    id("org.jetbrains.kotlin.jvm")
    id("org.jetbrains.intellij.platform")
}

group = "com.chiragkachhela"
version = "0.1.1"

kotlin { jvmToolchain(21) }

dependencies {
    intellijPlatform {
        intellijIdeaCommunity("2025.1") // the oldest IDE we support
        pluginVerifier()
    }
}

intellijPlatform {
    buildSearchableOptions = false
    publishing { token = providers.environmentVariable("JETBRAINS_TOKEN") }
    pluginVerification {
        ides { create(IntelliJPlatformType.IntellijIdea, "2026.3.2") } // a new one, to notice what was removed
    }
    pluginConfiguration {
        ideaVersion {
            sinceBuild = "251"
            untilBuild = provider { null }
        }
    }
}

tasks.withType<RunIdeTask>().configureEach {
    // For trying it out: ./gradlew runIde --args=/path/to/a/repository
    systemProperty("idea.trust.all.projects", "true")
    systemProperty("ide.show.tips.on.startup.default.value", "false")
    systemProperty("jb.consents.confirmation.enabled", "false")
    systemProperty("jb.privacy.policy.text", "<!--999.999-->")
    providers.gradleProperty("debugPort").orNull?.let { systemProperty("ide.browser.jcef.debug.port", it) }
}

// The same in a new IDE: ./gradlew runNewIde --args=/path/to/a/repository
val runNewIde by intellijPlatformTesting.runIde.registering {
    type = IntelliJPlatformType.IntellijIdea
    version = "2026.3.2"
}

tasks.processResources {
    // The page and the Git code are the same files as in the VS Code extension.
    from("../media") { into("graph/media"); include("*.js", "*.css") }
    from("../src") { into("graph/src") }
    from(resources.text.fromString(version.toString())) { into("graph"); rename { "version.txt" } }
}
