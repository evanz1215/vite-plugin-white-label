<script setup lang="ts">
import Hero from "@brand-components/Hero.vue";
import Footer from "@brand-components/Footer.vue";
import message from "@brand/message";
import brand from "virtual:white-label";

useHead({ title: brand.title ?? brand.name });
</script>

<template>
  <main>
    <img id="logo" src="/logo.svg" alt="" width="48" height="48" />
    <Hero />
    <p id="message">{{ message }}</p>
    <p id="chain">{{ brand.chain.join(" > ") }}</p>
    <Footer />
  </main>
</template>
