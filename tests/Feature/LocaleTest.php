<?php

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class LocaleTest extends TestCase
{
    use RefreshDatabase;

    public function test_a_visitor_reads_english_until_they_choose(): void
    {
        $this->get('/')->assertOk()
            ->assertSee('<html lang="en" dir="ltr">', false)
            ->assertSee('Every street you leave dry will empty.')
            ->assertSee(route('locale', 'ar'), false);
    }

    public function test_the_switch_is_remembered_in_a_cookie(): void
    {
        $this->from('/leaderboard')->get('/locale/ar')
            ->assertRedirect('/leaderboard')
            ->assertCookie('locale', 'ar');
    }

    public function test_arabic_pages_are_arabic_and_right_to_left(): void
    {
        $this->withCookie('locale', 'ar')->get('/')->assertOk()
            ->assertSee('<html lang="ar" dir="rtl">', false)
            ->assertDontSee('Every street you leave dry will empty.')
            ->assertSee(route('locale', 'en'), false);
    }

    public function test_only_the_two_languages_are_taken(): void
    {
        $this->get('/locale/fr')->assertNotFound();

        $this->withCookie('locale', 'fr')->get('/')->assertSee('<html lang="en" dir="ltr">', false);
    }

    public function test_form_errors_are_arabic(): void
    {
        app()->setLocale('ar');

        foreach (['required', 'email', 'unique', 'confirmed', 'in'] as $rule) {
            $this->assertNotSame("validation.$rule", __("validation.$rule"));
            $this->assertMatchesRegularExpression('/\p{Arabic}/u', __("validation.$rule"));
        }

        $this->assertMatchesRegularExpression('/\p{Arabic}/u', __('validation.min.string'));
    }
}
